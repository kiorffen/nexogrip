use crate::drivers::RawExecOutput;
use crate::models::{ConnectionProfile, DbKind, SchemaField, SchemaObject, SchemaSummary};
use reqwest::{Client, Method};
use serde_json::{json, Map, Value};
use std::time::Duration;

fn es_base_url(profile: &ConnectionProfile) -> String {
    let scheme = if profile.extra.as_deref().unwrap_or("").contains("https") {
        "https"
    } else {
        "http"
    };
    format!("{}://{}:{}", scheme, profile.host, profile.port)
}

fn http_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))
}

fn apply_auth(req: reqwest::RequestBuilder, profile: &ConnectionProfile, password: Option<String>) -> reqwest::RequestBuilder {
    if !profile.username.is_empty() {
        req.basic_auth(&profile.username, password)
    } else {
        req
    }
}

pub async fn test_es(profile: &ConnectionProfile, password: Option<String>) -> Result<String, String> {
    let client = http_client()?;
    let url = format!("{}/", es_base_url(profile));
    let resp = apply_auth(client.get(url), profile, password)
        .send()
        .await
        .map_err(|e| format!("Elasticsearch 连接失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Elasticsearch 状态异常: HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let ver = body
        .get("version")
        .and_then(|v| v.get("number"))
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");
    Ok(format!("Elasticsearch 连接成功（v{}）", ver))
}

pub async fn schema_es(profile: &ConnectionProfile, password: Option<String>) -> Result<SchemaSummary, String> {
    let client = http_client()?;
    let base = es_base_url(profile);
    let url = format!("{}/_cat/indices?format=json&h=index,docs.count,store.size", base);
    let resp = apply_auth(client.get(url), profile, password.clone())
        .send()
        .await
        .map_err(|e| format!("读取 ES 索引列表失败: {}", e))?;
    let indices: Vec<Value> = resp.json().await.map_err(|e| format!("解析 ES 索引列表失败: {}", e))?;

    let mut objects = Vec::new();
    for item in indices.into_iter().take(50) {
        let name = match item.get("index").and_then(|v| v.as_str()) {
            Some(n) if !n.starts_with('.') => n.to_string(),
            _ => continue,
        };
        let docs = item.get("docs.count").and_then(|v| v.as_str()).unwrap_or("0");
        let size = item.get("store.size").and_then(|v| v.as_str()).unwrap_or("-");

        let mut fields = Vec::new();
        let mapping_url = format!("{}/{}/_mapping", base, name);
        if let Ok(m_resp) = apply_auth(client.get(mapping_url), profile, password.clone()).send().await {
            if let Ok(m_json) = m_resp.json::<Value>().await {
                if let Some(props) = m_json
                    .get(&name)
                    .and_then(|v| v.get("mappings"))
                    .and_then(|v| v.get("properties"))
                    .and_then(|v| v.as_object())
                {
                    for (k, v) in props {
                        let ftype = v.get("type").and_then(|t| t.as_str()).unwrap_or("object").to_string();
                        fields.push(SchemaField {
                            name: k.clone(),
                            field_type: ftype,
                            nullable: true,
                            is_key: false,
                        });
                    }
                }
            }
        }

        objects.push(SchemaObject {
            sample_query: format!("FROM {} | LIMIT 20", name),
            name,
            object_type: "index".to_string(),
            meta: format!("{} docs · {}", docs, size),
            fields,
        });
    }

    Ok(SchemaSummary {
        connection_id: profile.id.clone(),
        kind: DbKind::Elasticsearch,
        database: if profile.database.is_empty() { "_all".to_string() } else { profile.database.clone() },
        available_databases: vec!["_all".to_string()],
        note: format!("已加载 {} 个业务索引与 _mapping", objects.len()),
        objects,
    })
}

pub async fn exec_es(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Result<RawExecOutput, String> {
    let client = http_client()?;
    let base = es_base_url(profile);
    let trimmed = query.trim();
    let upper = trimmed.to_uppercase();

    // 1. ES|QL 查询
    if upper.starts_with("FROM ") || upper.starts_with("ROW ") || upper.starts_with("SHOW ") {
        let url = format!("{}/_query", base);
        let resp = apply_auth(client.post(url).json(&json!({ "query": trimmed })), profile, password)
            .send()
            .await
            .map_err(|e| format!("ES|QL 请求失败: {}", e))?;
        let status = resp.status();
        let body: Value = resp.json().await.map_err(|e| e.to_string())?;
        if !status.is_success() {
            return Err(format!("ES|QL 错误 ({}): {}", status, body));
        }
        let columns: Vec<String> = body
            .get("columns")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|c| c.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let rows: Vec<Value> = body
            .get("values")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|row| {
                        let mut m = Map::new();
                        if let Some(vals) = row.as_array() {
                            for (idx, col_name) in columns.iter().enumerate() {
                                m.insert(col_name.clone(), vals.get(idx).cloned().unwrap_or(Value::Null));
                            }
                        }
                        Value::Object(m)
                    })
                    .collect()
            })
            .unwrap_or_default();
        return Ok(RawExecOutput {
            columns,
            message: format!("ES|QL 返回 {} 行", rows.len()),
            rows,
            affected_rows: None,
        });
    }

    // 2. REST 形式：METHOD /path\n{body}
    let mut lines = trimmed.lines();
    let first_line = lines.next().unwrap_or("").trim();
    let rest_body: String = lines.collect::<Vec<_>>().join("\n").trim().to_string();
    let parts: Vec<&str> = first_line.split_whitespace().collect();
    if parts.len() >= 2 {
        let method = Method::from_bytes(parts[0].to_uppercase().as_bytes())
            .map_err(|_| format!("不支持的 HTTP 方法: {}", parts[0]))?;
        let path = if parts[1].starts_with('/') {
            parts[1].to_string()
        } else {
            format!("/{}", parts[1])
        };
        let url = format!("{}{}", base, path);
        let mut req = apply_auth(client.request(method, url), profile, password);
        if !rest_body.is_empty() {
            let body_json: Value = serde_json::from_str(&rest_body)
                .map_err(|e| format!("REST 请求体 JSON 格式错误: {}", e))?;
            req = req.json(&body_json);
        }
        let resp = req.send().await.map_err(|e| format!("ES REST 请求失败: {}", e))?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or_else(|_| json!({ "status": status.as_u16() }));
        if !status.is_success() {
            return Err(format!("ES 请求失败 ({}): {}", status, body));
        }
        return Ok(es_json_to_output(body));
    }

    Err("请输入 ES|QL（例如 FROM index | LIMIT 20）或 REST（例如 GET /_cat/indices?format=json）".to_string())
}

fn es_json_to_output(body: Value) -> RawExecOutput {
    if let Some(arr) = body.as_array() {
        let rows = arr.clone();
        let columns = rows
            .first()
            .and_then(|v| v.as_object())
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        return RawExecOutput {
            columns,
            message: format!("返回 {} 条", rows.len()),
            rows,
            affected_rows: None,
        };
    }
    if let Some(hits) = body.get("hits").and_then(|v| v.get("hits")).and_then(|v| v.as_array()) {
        let rows: Vec<Value> = hits
            .iter()
            .map(|h| {
                let mut m = Map::new();
                if let Some(id) = h.get("_id") {
                    m.insert("_id".to_string(), id.clone());
                }
                if let Some(idx) = h.get("_index") {
                    m.insert("_index".to_string(), idx.clone());
                }
                if let Some(src) = h.get("_source").and_then(|v| v.as_object()) {
                    for (k, v) in src {
                        m.insert(k.clone(), v.clone());
                    }
                }
                Value::Object(m)
            })
            .collect();
        let columns = rows
            .first()
            .and_then(|v| v.as_object())
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        return RawExecOutput {
            columns,
            message: format!("命中 {} 条文档", rows.len()),
            rows,
            affected_rows: None,
        };
    }
    RawExecOutput {
        columns: vec!["response".to_string()],
        rows: vec![json!({ "response": body })],
        affected_rows: None,
        message: "ES 请求成功".to_string(),
    }
}
