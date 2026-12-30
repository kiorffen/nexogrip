use crate::drivers::RawExecOutput;
use crate::models::{ConnectionProfile, DbKind, SchemaField, SchemaObject, SchemaSummary};
use redis::aio::MultiplexedConnection;
use serde_json::{json, Value};
use std::collections::BTreeMap;

async fn connect_redis(profile: &ConnectionProfile, password: Option<String>) -> Result<MultiplexedConnection, String> {
    let db_idx = if profile.database.trim().is_empty() {
        "0"
    } else {
        profile.database.trim()
    };
    let auth = match (profile.username.is_empty(), password) {
        (true, Some(pw)) if !pw.is_empty() => format!(":{}@", url_encode(&pw)),
        (false, Some(pw)) if !pw.is_empty() => format!("{}:{}@", url_encode(&profile.username), url_encode(&pw)),
        _ => String::new(),
    };
    let url = format!("redis://{}{}:{}/{}", auth, profile.host, profile.port, db_idx);
    let client = redis::Client::open(url).map_err(|e| format!("Redis URI 无效: {}", e))?;
    client
        .get_multiplexed_async_connection()
        .await
        .map_err(|e| format!("Redis 连接失败: {}", e))
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub async fn test_redis(profile: &ConnectionProfile, password: Option<String>) -> Result<String, String> {
    let mut conn = connect_redis(profile, password).await?;
    let pong: String = redis::cmd("PING")
        .query_async(&mut conn)
        .await
        .map_err(|e| format!("Redis PING 失败: {}", e))?;
    let dbsize: i64 = redis::cmd("DBSIZE").query_async(&mut conn).await.unwrap_or(0);
    Ok(format!("Redis 连接成功（{} · {} keys）", pong, dbsize))
}

pub async fn schema_redis(profile: &ConnectionProfile, password: Option<String>) -> Result<SchemaSummary, String> {
    let mut conn = connect_redis(profile, password).await?;
    let mut cursor: u64 = 0;
    let mut prefix_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut total_sampled = 0usize;

    // 仅使用非阻塞 SCAN 采样最多 3 轮
    for _ in 0..3 {
        let (next_cursor, keys): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("COUNT")
            .arg(100)
            .query_async(&mut conn)
            .await
            .map_err(|e| format!("Redis SCAN 失败: {}", e))?;
        for k in keys {
            total_sampled += 1;
            let prefix = if let Some((head, _)) = k.split_once(':') {
                format!("{}:*", head)
            } else {
                k
            };
            *prefix_counts.entry(prefix).or_insert(0) += 1;
        }
        cursor = next_cursor;
        if cursor == 0 {
            break;
        }
    }

    let objects = prefix_counts
        .into_iter()
        .map(|(prefix, count)| SchemaObject {
            sample_query: format!("SCAN 0 MATCH {} COUNT 30", prefix),
            meta: format!("{} 采样", count),
            name: prefix,
            object_type: "key_pattern".to_string(),
            fields: vec![SchemaField {
                name: "command".to_string(),
                field_type: "SCAN / GET / HGETALL".to_string(),
                nullable: false,
                is_key: true,
            }],
        })
        .collect::<Vec<_>>();

    Ok(SchemaSummary {
        connection_id: profile.id.clone(),
        kind: DbKind::Redis,
        database: if profile.database.is_empty() { "0".to_string() } else { profile.database.clone() },
        available_databases: (0..16).map(|i| i.to_string()).collect(),
        note: format!("SCAN 采样 {} 个 Key，聚合为 {} 类前缀", total_sampled, objects.len()),
        objects,
    })
}

pub async fn exec_redis(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Result<RawExecOutput, String> {
    let mut conn = connect_redis(profile, password).await?;
    let tokens = split_command(query);
    if tokens.is_empty() {
        return Err("Redis 命令为空".to_string());
    }

    let mut cmd = redis::cmd(&tokens[0]);
    for arg in &tokens[1..] {
        cmd.arg(arg);
    }

    let val: redis::Value = cmd
        .query_async(&mut conn)
        .await
        .map_err(|e| format!("Redis 执行失败: {}", e))?;

    let rows = redis_value_to_rows(&tokens[0].to_uppercase(), val);
    let columns = if let Some(Value::Object(m)) = rows.first() {
        m.keys().cloned().collect()
    } else {
        vec!["result".to_string()]
    };
    let cnt = rows.len();
    Ok(RawExecOutput {
        columns,
        rows,
        affected_rows: None,
        message: format!("Redis {} 完成（{} 条）", tokens[0].to_uppercase(), cnt),
    })
}

fn redis_value_to_rows(cmd: &str, val: redis::Value) -> Vec<Value> {
    if cmd == "SCAN" {
        if let redis::Value::Array(ref items) = val {
            if items.len() == 2 {
                let cursor = redis_val_to_string(&items[0]);
                if let redis::Value::Array(keys) = &items[1] {
                    if keys.is_empty() {
                        return vec![json!({ "cursor": cursor, "key": "(empty)" })];
                    }
                    return keys
                        .iter()
                        .map(|k| json!({ "cursor": cursor, "key": redis_val_to_string(k) }))
                        .collect();
                }
            }
        }
    }
    if cmd == "HGETALL" {
        if let redis::Value::Array(ref items) = val {
            let mut rows = Vec::new();
            for chunk in items.chunks(2) {
                if chunk.len() == 2 {
                    rows.push(json!({
                        "field": redis_val_to_string(&chunk[0]),
                        "value": redis_val_to_string(&chunk[1])
                    }));
                }
            }
            return rows;
        }
    }
    match val {
        redis::Value::Array(items) => items
            .into_iter()
            .enumerate()
            .map(|(i, v)| json!({ "index": i, "value": redis_val_to_string(&v) }))
            .collect(),
        other => vec![json!({ "result": redis_val_to_string(&other) })],
    }
}

fn redis_val_to_string(v: &redis::Value) -> String {
    match v {
        redis::Value::Nil => "(nil)".to_string(),
        redis::Value::Int(i) => i.to_string(),
        redis::Value::BulkString(b) => String::from_utf8_lossy(b).to_string(),
        redis::Value::SimpleString(s) => s.clone(),
        redis::Value::Okay => "OK".to_string(),
        redis::Value::Double(f) => f.to_string(),
        redis::Value::Boolean(b) => b.to_string(),
        redis::Value::Array(arr) => {
            let parts: Vec<String> = arr.iter().map(redis_val_to_string).collect();
            format!("[{}]", parts.join(", "))
        }
        other => format!("{:?}", other),
    }
}

fn split_command(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut in_quote: Option<char> = None;
    let mut escape = false;

    for ch in input.trim().chars() {
        if escape {
            cur.push(ch);
            escape = false;
            continue;
        }
        if ch == '\\' && in_quote.is_some() {
            escape = true;
            continue;
        }
        if let Some(q) = in_quote {
            if ch == q {
                in_quote = None;
            } else {
                cur.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            in_quote = Some(ch);
        } else if ch.is_whitespace() {
            if !cur.is_empty() {
                args.push(cur.clone());
                cur.clear();
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.is_empty() {
        args.push(cur);
    }
    args
}
