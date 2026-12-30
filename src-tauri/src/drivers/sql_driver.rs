use crate::drivers::RawExecOutput;
use crate::models::{ConnectionProfile, DbKind, SchemaField, SchemaObject, SchemaSummary};
use serde_json::{Map, Value};
use sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions, MySqlRow};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions, PgRow};
use sqlx::{Column, Row, TypeInfo, ValueRef};
use std::collections::HashMap;
use std::time::Duration;

fn mysql_opts(profile: &ConnectionProfile, password: Option<String>) -> MySqlConnectOptions {
    let mut opts = MySqlConnectOptions::new()
        .host(&profile.host)
        .port(profile.port)
        .username(&profile.username)
        .database(&profile.database);
    if let Some(pw) = password {
        opts = opts.password(&pw);
    }
    opts
}

fn pg_opts(profile: &ConnectionProfile, password: Option<String>) -> PgConnectOptions {
    let mut opts = PgConnectOptions::new()
        .host(&profile.host)
        .port(profile.port)
        .username(&profile.username)
        .database(&profile.database);
    if let Some(pw) = password {
        opts = opts.password(&pw);
    }
    opts
}

pub async fn test_mysql(profile: &ConnectionProfile, password: Option<String>) -> Result<String, String> {
    let pool = MySqlPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(mysql_opts(profile, password))
        .await
        .map_err(|e| format!("MySQL 连接失败: {}", e))?;
    let row: (String,) = sqlx::query_as("SELECT VERSION()")
        .fetch_one(&pool)
        .await
        .map_err(|e| format!("MySQL 探活失败: {}", e))?;
    pool.close().await;
    Ok(format!("MySQL 连接成功（{}）", row.0))
}

pub async fn test_postgres(profile: &ConnectionProfile, password: Option<String>) -> Result<String, String> {
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(pg_opts(profile, password))
        .await
        .map_err(|e| format!("PostgreSQL 连接失败: {}", e))?;
    let row: (String,) = sqlx::query_as("SELECT version()")
        .fetch_one(&pool)
        .await
        .map_err(|e| format!("PostgreSQL 探活失败: {}", e))?;
    pool.close().await;
    let short = row.0.split_whitespace().take(2).collect::<Vec<_>>().join(" ");
    Ok(format!("{} 连接成功", short))
}

pub async fn schema_mysql(profile: &ConnectionProfile, password: Option<String>) -> Result<SchemaSummary, String> {
    let pool = MySqlPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(mysql_opts(profile, password))
        .await
        .map_err(|e| format!("MySQL 连接失败: {}", e))?;

    let tables: Vec<(String, String, Option<i64>)> = sqlx::query_as(
        "SELECT CAST(TABLE_NAME AS CHAR), CAST(TABLE_TYPE AS CHAR), CAST(TABLE_ROWS AS SIGNED)
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME
         LIMIT 100",
    )
    .bind(&profile.database)
    .fetch_all(&pool)
    .await
    .map_err(|e| format!("读取 MySQL 表列表失败: {}", e))?;

    let cols: Vec<(String, String, String, String, String)> = sqlx::query_as(
        "SELECT CAST(TABLE_NAME AS CHAR), CAST(COLUMN_NAME AS CHAR), CAST(COLUMN_TYPE AS CHAR), CAST(IS_NULLABLE AS CHAR), CAST(COLUMN_KEY AS CHAR)
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, ORDINAL_POSITION",
    )
    .bind(&profile.database)
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    let mut col_map: HashMap<String, Vec<SchemaField>> = HashMap::new();
    for (tname, cname, ctype, is_null, ckey) in cols {
        col_map.entry(tname).or_default().push(SchemaField {
            name: cname,
            field_type: ctype,
            nullable: is_null.eq_ignore_ascii_case("YES"),
            is_key: !ckey.is_empty(),
        });
    }

    let objects = tables
        .into_iter()
        .map(|(name, ttype, rows)| {
            let meta = rows.map(|r| format!("~{} 行", r)).unwrap_or_else(|| ttype.clone());
            let fields = col_map.remove(&name).unwrap_or_default();
            SchemaObject {
                sample_query: format!("SELECT * FROM `{}` LIMIT 20;", name),
                name,
                object_type: if ttype.contains("VIEW") { "view" } else { "table" }.to_string(),
                meta,
                fields,
            }
        })
        .collect::<Vec<_>>();

    let dbs: Vec<(String,)> = sqlx::query_as(
        "SELECT CAST(SCHEMA_NAME AS CHAR) FROM information_schema.SCHEMATA
         WHERE SCHEMA_NAME NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
         ORDER BY SCHEMA_NAME",
    )
    .fetch_all(&pool)
    .await
    .unwrap_or_default();
    let available_databases: Vec<String> = dbs.into_iter().map(|d| d.0).collect();

    pool.close().await;
    Ok(SchemaSummary {
        connection_id: profile.id.clone(),
        kind: DbKind::Mysql,
        database: profile.database.clone(),
        available_databases,
        note: format!("已加载 {} 个对象", objects.len()),
        objects,
    })
}

pub async fn schema_postgres(profile: &ConnectionProfile, password: Option<String>) -> Result<SchemaSummary, String> {
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(pg_opts(profile, password))
        .await
        .map_err(|e| format!("PostgreSQL 连接失败: {}", e))?;

    let tables: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT table_schema, table_name, table_type
         FROM information_schema.tables
         WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
         ORDER BY table_schema, table_name
         LIMIT 100",
    )
    .fetch_all(&pool)
    .await
    .map_err(|e| format!("读取 PostgreSQL 表列表失败: {}", e))?;

    let cols: Vec<(String, String, String, String, String)> = sqlx::query_as(
        "SELECT table_schema, table_name, column_name, data_type, is_nullable
         FROM information_schema.columns
         WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
         ORDER BY table_schema, table_name, ordinal_position",
    )
    .fetch_all(&pool)
    .await
    .unwrap_or_default();

    let mut col_map: HashMap<String, Vec<SchemaField>> = HashMap::new();
    for (schema, tname, cname, dtype, is_null) in cols {
        let key = format!("{}.{}", schema, tname);
        col_map.entry(key).or_default().push(SchemaField {
            name: cname,
            field_type: dtype,
            nullable: is_null.eq_ignore_ascii_case("YES"),
            is_key: false,
        });
    }

    let objects = tables
        .into_iter()
        .map(|(schema, name, ttype)| {
            let full = format!("{}.{}", schema, name);
            let fields = col_map.remove(&full).unwrap_or_default();
            let field_cnt = fields.len();
            SchemaObject {
                sample_query: format!("SELECT * FROM \"{}\".\"{}\" LIMIT 20;", schema, name),
                name: full,
                object_type: if ttype.contains("VIEW") { "view" } else { "table" }.to_string(),
                meta: format!("{} 列", field_cnt),
                fields,
            }
        })
        .collect::<Vec<_>>();

    let dbs: Vec<(String,)> = sqlx::query_as(
        "SELECT datname FROM pg_database
         WHERE datistemplate = false AND datallowconn = true
         ORDER BY datname",
    )
    .fetch_all(&pool)
    .await
    .unwrap_or_default();
    let available_databases: Vec<String> = dbs.into_iter().map(|d| d.0).collect();

    pool.close().await;
    Ok(SchemaSummary {
        connection_id: profile.id.clone(),
        kind: DbKind::Postgres,
        database: profile.database.clone(),
        available_databases,
        note: format!("已加载 {} 个对象", objects.len()),
        objects,
    })
}

pub async fn exec_mysql(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Result<RawExecOutput, String> {
    let pool = MySqlPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(mysql_opts(profile, password))
        .await
        .map_err(|e| format!("MySQL 连接失败: {}", e))?;

    let trimmed = query.trim();
    let is_read = is_row_returning_sql(trimmed);
    let use_text_protocol = needs_mysql_text_protocol(trimmed);
    let result = if is_read {
        let rows = if use_text_protocol {
            sqlx::raw_sql(trimmed)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("MySQL 执行失败: {}", e))?
        } else {
            sqlx::query(trimmed)
                .fetch_all(&pool)
                .await
                .map_err(|e| format!("MySQL 执行失败: {}", e))?
        };
        let mut columns = Vec::new();
        if let Some(first) = rows.first() {
            columns = first.columns().iter().map(|c| c.name().to_string()).collect();
        }
        let json_rows: Vec<Value> = rows.iter().map(mysql_row_to_json).collect();
        let cnt = json_rows.len();
        Ok(RawExecOutput {
            columns,
            rows: json_rows,
            affected_rows: None,
            message: format!("返回 {} 行", cnt),
        })
    } else {
        let done = if use_text_protocol {
            sqlx::raw_sql(trimmed)
                .execute(&pool)
                .await
                .map_err(|e| format!("MySQL 执行失败: {}", e))?
        } else {
            sqlx::query(trimmed)
                .execute(&pool)
                .await
                .map_err(|e| format!("MySQL 写入失败: {}", e))?
        };
        let affected = done.rows_affected();
        Ok(RawExecOutput {
            columns: vec!["affected_rows".to_string()],
            rows: vec![serde_json::json!({ "affected_rows": affected })],
            affected_rows: Some(affected),
            message: format!("写入完成，影响 {} 行", affected),
        })
    };

    pool.close().await;
    result
}

pub async fn exec_postgres(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Result<RawExecOutput, String> {
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(pg_opts(profile, password))
        .await
        .map_err(|e| format!("PostgreSQL 连接失败: {}", e))?;

    let trimmed = query.trim();
    let is_read = is_row_returning_sql(trimmed);
    let result = if is_read {
        let rows = sqlx::query(trimmed)
            .fetch_all(&pool)
            .await
            .map_err(|e| format!("PostgreSQL 执行失败: {}", e))?;
        let mut columns = Vec::new();
        if let Some(first) = rows.first() {
            columns = first.columns().iter().map(|c| c.name().to_string()).collect();
        }
        let json_rows: Vec<Value> = rows.iter().map(pg_row_to_json).collect();
        let cnt = json_rows.len();
        Ok(RawExecOutput {
            columns,
            rows: json_rows,
            affected_rows: None,
            message: format!("返回 {} 行", cnt),
        })
    } else {
        let done = sqlx::query(trimmed)
            .execute(&pool)
            .await
            .map_err(|e| format!("PostgreSQL 写入失败: {}", e))?;
        let affected = done.rows_affected();
        Ok(RawExecOutput {
            columns: vec!["affected_rows".to_string()],
            rows: vec![serde_json::json!({ "affected_rows": affected })],
            affected_rows: Some(affected),
            message: format!("写入完成，影响 {} 行", affected),
        })
    };

    pool.close().await;
    result
}

pub async fn estimate_mysql(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Option<i64> {
    let count_sql = build_count_preview_sql(query)?;
    let pool = MySqlPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(4))
        .connect_with(mysql_opts(profile, password))
        .await
        .ok()?;
    let res: Option<(i64,)> = sqlx::query_as(&count_sql).fetch_optional(&pool).await.ok().flatten();
    pool.close().await;
    res.map(|r| r.0)
}

pub async fn estimate_postgres(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Option<i64> {
    let count_sql = build_count_preview_sql(query)?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(4))
        .connect_with(pg_opts(profile, password))
        .await
        .ok()?;
    let res: Option<(i64,)> = sqlx::query_as(&count_sql).fetch_optional(&pool).await.ok().flatten();
    pool.close().await;
    res.map(|r| r.0)
}

fn build_count_preview_sql(query: &str) -> Option<String> {
    let clean = query.trim().trim_end_matches(';');
    let upper = clean.to_uppercase();
    if upper.starts_with("DELETE FROM ") {
        let rest = &clean[12..];
        return Some(format!("SELECT COUNT(*) FROM {}", rest));
    }
    if upper.starts_with("UPDATE ") {
        let set_pos = upper.find(" SET ")?;
        let table = clean[7..set_pos].trim();
        let where_pos = upper.find(" WHERE ")?;
        let cond = clean[where_pos + 7..].trim();
        return Some(format!("SELECT COUNT(*) FROM {} WHERE {}", table, cond));
    }
    None
}

fn is_row_returning_sql(sql: &str) -> bool {
    let upper = sql.trim_start().to_uppercase();
    upper.starts_with("SELECT")
        || upper.starts_with("WITH")
        || upper.starts_with("SHOW")
        || upper.starts_with("DESCRIBE")
        || upper.starts_with("DESC ")
        || upper.starts_with("EXPLAIN")
        || upper.contains(" RETURNING ")
}

/// MySQL 8.4 中部分元数据/会话指令不支持 Prepared Statement 二进制协议（否则报 1295 HY000）
fn needs_mysql_text_protocol(sql: &str) -> bool {
    let upper = sql.trim_start().to_uppercase();
    upper.starts_with("SHOW ")
        || upper.starts_with("USE ")
        || upper.starts_with("DESC ")
        || upper.starts_with("DESCRIBE ")
        || upper.starts_with("EXPLAIN ")
        || upper.starts_with("SET ")
        || upper.starts_with("CREATE ")
        || upper.starts_with("ALTER ")
        || upper.starts_with("DROP ")
        || upper.starts_with("TRUNCATE ")
}

fn mysql_row_to_json(row: &MySqlRow) -> Value {
    let mut map = Map::new();
    for (i, col) in row.columns().iter().enumerate() {
        let name = col.name().to_string();
        let raw_ref = row.try_get_raw(i);
        let val = match raw_ref {
            Ok(r) if r.is_null() => Value::Null,
            _ => {
                let t = col.type_info().name().to_uppercase();
                if t.contains("INT") {
                    row.try_get::<i64, _>(i)
                        .map(Value::from)
                        .or_else(|_| row.try_get::<u64, _>(i).map(Value::from))
                        .unwrap_or(Value::Null)
                } else if t.contains("BOOL") || t == "BIT" {
                    row.try_get::<bool, _>(i).map(Value::from).unwrap_or(Value::Null)
                } else if t.contains("FLOAT") || t.contains("DOUBLE") {
                    row.try_get::<f64, _>(i).map(Value::from).unwrap_or(Value::Null)
                } else if t.contains("DECIMAL") {
                    row.try_get::<sqlx::types::Decimal, _>(i)
                        .map(|d| Value::String(d.to_string()))
                        .unwrap_or(Value::Null)
                } else if t.contains("JSON") {
                    row.try_get::<Value, _>(i)
                        .or_else(|_| row.try_get::<String, _>(i).map(Value::String))
                        .unwrap_or(Value::Null)
                } else if t.contains("DATETIME") || t.contains("TIMESTAMP") {
                    row.try_get::<chrono::NaiveDateTime, _>(i)
                        .map(|d| Value::String(d.format("%Y-%m-%d %H:%M:%S").to_string()))
                        .or_else(|_| row.try_get::<chrono::DateTime<chrono::Utc>, _>(i).map(|d| Value::String(d.to_rfc3339())))
                        .unwrap_or(Value::Null)
                } else if t == "DATE" {
                    row.try_get::<chrono::NaiveDate, _>(i)
                        .map(|d| Value::String(d.to_string()))
                        .unwrap_or(Value::Null)
                } else if t == "BLOB" || t == "TINYBLOB" || t == "MEDIUMBLOB" || t == "LONGBLOB" {
                    row.try_get::<Vec<u8>, _>(i)
                        .map(|b| Value::String(format!("<{} bytes>", b.len())))
                        .unwrap_or(Value::Null)
                } else {
                    row.try_get::<String, _>(i)
                        .map(Value::String)
                        .or_else(|_| {
                            row.try_get::<Vec<u8>, _>(i)
                                .map(|b| Value::String(String::from_utf8_lossy(&b).to_string()))
                        })
                        .unwrap_or(Value::Null)
                }
            }
        };
        map.insert(name, val);
    }
    Value::Object(map)
}

fn pg_row_to_json(row: &PgRow) -> Value {
    let mut map = Map::new();
    for (i, col) in row.columns().iter().enumerate() {
        let name = col.name().to_string();
        let raw_ref = row.try_get_raw(i);
        let val = match raw_ref {
            Ok(r) if r.is_null() => Value::Null,
            _ => {
                let t = col.type_info().name().to_uppercase();
                if t.contains("INT") {
                    row.try_get::<i64, _>(i)
                        .map(Value::from)
                        .or_else(|_| row.try_get::<i32, _>(i).map(Value::from))
                        .or_else(|_| row.try_get::<i16, _>(i).map(Value::from))
                        .unwrap_or(Value::Null)
                } else if t == "BOOL" {
                    row.try_get::<bool, _>(i).map(Value::from).unwrap_or(Value::Null)
                } else if t.contains("FLOAT") {
                    row.try_get::<f64, _>(i)
                        .map(Value::from)
                        .or_else(|_| row.try_get::<f32, _>(i).map(|v| Value::from(v as f64)))
                        .unwrap_or(Value::Null)
                } else if t == "NUMERIC" {
                    row.try_get::<sqlx::types::Decimal, _>(i)
                        .map(|d| Value::String(d.to_string()))
                        .unwrap_or(Value::Null)
                } else if t.contains("JSON") {
                    row.try_get::<Value, _>(i).unwrap_or(Value::Null)
                } else if t == "UUID" {
                    row.try_get::<uuid::Uuid, _>(i)
                        .map(|u| Value::String(u.to_string()))
                        .unwrap_or(Value::Null)
                } else if t.contains("TIMESTAMPTZ") {
                    row.try_get::<chrono::DateTime<chrono::Utc>, _>(i)
                        .map(|d| Value::String(d.format("%Y-%m-%d %H:%M:%S UTC").to_string()))
                        .unwrap_or(Value::Null)
                } else if t.contains("TIMESTAMP") {
                    row.try_get::<chrono::NaiveDateTime, _>(i)
                        .map(|d| Value::String(d.format("%Y-%m-%d %H:%M:%S").to_string()))
                        .unwrap_or(Value::Null)
                } else if t == "DATE" {
                    row.try_get::<chrono::NaiveDate, _>(i)
                        .map(|d| Value::String(d.to_string()))
                        .unwrap_or(Value::Null)
                } else if t == "BYTEA" {
                    row.try_get::<Vec<u8>, _>(i)
                        .map(|b| Value::String(format!("<{} bytes>", b.len())))
                        .unwrap_or(Value::Null)
                } else {
                    row.try_get::<String, _>(i).map(Value::String).unwrap_or(Value::Null)
                }
            }
        };
        map.insert(name, val);
    }
    Value::Object(map)
}
