use crate::drivers::RawExecOutput;
use crate::models::{ConnectionProfile, DbKind, SchemaField, SchemaObject, SchemaSummary};
use futures_util::TryStreamExt;
use mongodb::bson::{self, doc, Bson, Document};
use mongodb::options::ClientOptions;
use mongodb::Client;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;

async fn connect_mongo(profile: &ConnectionProfile, password: Option<String>) -> Result<Client, String> {
    let auth = match (profile.username.is_empty(), password) {
        (false, Some(pw)) if !pw.is_empty() => format!("{}:{}@", url_encode(&profile.username), url_encode(&pw)),
        (false, _) => format!("{}@", url_encode(&profile.username)),
        _ => String::new(),
    };
    let db = if profile.database.is_empty() { "admin" } else { &profile.database };
    let query = profile
        .extra
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|s| format!("?{}", s))
        .unwrap_or_else(|| {
            if !profile.username.is_empty() {
                "?authSource=admin".to_string()
            } else {
                String::new()
            }
        });
    let uri = format!("mongodb://{}{}:{}/{}{}", auth, profile.host, profile.port, db, query);
    let mut opts = ClientOptions::parse(&uri)
        .await
        .map_err(|e| format!("MongoDB URI 无效: {}", e))?;
    opts.server_selection_timeout = Some(Duration::from_secs(5));
    Client::with_options(opts).map_err(|e| format!("MongoDB 初始化失败: {}", e))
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

pub async fn test_mongo(profile: &ConnectionProfile, password: Option<String>) -> Result<String, String> {
    let client = connect_mongo(profile, password).await?;
    let db_name = if profile.database.is_empty() { "admin" } else { &profile.database };
    client
        .database(db_name)
        .run_command(doc! { "ping": 1 })
        .await
        .map_err(|e| format!("MongoDB PING 失败: {}", e))?;
    let dbs = client.list_database_names().await.unwrap_or_default();
    Ok(format!("MongoDB 连接成功（{} 个数据库）", dbs.len()))
}

pub async fn schema_mongo(profile: &ConnectionProfile, password: Option<String>) -> Result<SchemaSummary, String> {
    let client = connect_mongo(profile, password).await?;
    let db_name = if profile.database.is_empty() { "admin" } else { &profile.database };
    let db = client.database(db_name);
    let names = db
        .list_collection_names()
        .await
        .map_err(|e| format!("读取 MongoDB 集合列表失败: {}", e))?;

    let mut objects = Vec::new();
    for col_name in names.into_iter().take(50) {
        let coll = db.collection::<Document>(&col_name);
        let count = coll.estimated_document_count().await.unwrap_or(0);
        let mut field_types: BTreeMap<String, String> = BTreeMap::new();

        // 抽样最多 20 条文档推断 Schema
        if let Ok(mut cursor) = coll.find(doc! {}).limit(20).await {
            while let Ok(Some(d)) = cursor.try_next().await {
                for (k, v) in d {
                    field_types.entry(k).or_insert_with(|| bson_type_name(&v).to_string());
                }
            }
        }

        let fields = field_types
            .into_iter()
            .map(|(name, field_type)| SchemaField {
                is_key: name == "_id",
                name,
                field_type,
                nullable: true,
            })
            .collect::<Vec<_>>();

        objects.push(SchemaObject {
            sample_query: serde_json::to_string_pretty(&json!({
                "op": "find",
                "collection": col_name,
                "filter": {},
                "limit": 20
            }))
            .unwrap_or_default(),
            name: col_name,
            object_type: "collection".to_string(),
            meta: format!("~{} docs", count),
            fields,
        });
    }

    let available_databases = client.list_database_names().await.unwrap_or_default();

    Ok(SchemaSummary {
        connection_id: profile.id.clone(),
        kind: DbKind::Mongo,
        database: db_name.to_string(),
        available_databases,
        note: format!("已加载 {} 个集合（抽样推断字段）", objects.len()),
        objects,
    })
}

pub async fn exec_mongo(
    profile: &ConnectionProfile,
    password: Option<String>,
    query: &str,
) -> Result<RawExecOutput, String> {
    let client = connect_mongo(profile, password).await?;
    let default_db = if profile.database.is_empty() { "admin" } else { &profile.database };
    let cmd: Value = serde_json::from_str(query.trim())
        .map_err(|e| format!("MongoDB 命令需为合法 JSON: {}", e))?;

    let db_name = cmd.get("database").and_then(|v| v.as_str()).unwrap_or(default_db);
    let db = client.database(db_name);
    let op = cmd.get("op").and_then(|v| v.as_str()).unwrap_or("find").to_lowercase();

    if op == "listcollections" {
        let names = db
            .list_collection_names()
            .await
            .map_err(|e| format!("listCollections 失败: {}", e))?;
        let rows: Vec<Value> = names.into_iter().map(|n| json!({ "collection": n })).collect();
        return Ok(RawExecOutput {
            columns: vec!["collection".to_string()],
            message: format!("返回 {} 个集合", rows.len()),
            rows,
            affected_rows: None,
        });
    }

    let collection = cmd
        .get("collection")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 collection 字段".to_string())?;
    let coll = db.collection::<Document>(collection);

    match op.as_str() {
        "find" => {
            let filter = json_to_doc(cmd.get("filter"))?;
            let limit = cmd.get("limit").and_then(|v| v.as_i64()).unwrap_or(20).min(200);
            let mut cursor = coll
                .find(filter)
                .limit(limit)
                .await
                .map_err(|e| format!("MongoDB find 失败: {}", e))?;
            let mut rows = Vec::new();
            while let Some(d) = cursor.try_next().await.map_err(|e| e.to_string())? {
                rows.push(doc_to_json(d));
            }
            let columns = collect_columns(&rows);
            Ok(RawExecOutput {
                columns,
                message: format!("返回 {} 条文档", rows.len()),
                rows,
                affected_rows: None,
            })
        }
        "count" => {
            let filter = json_to_doc(cmd.get("filter"))?;
            let n = coll
                .count_documents(filter)
                .await
                .map_err(|e| format!("MongoDB count 失败: {}", e))?;
            Ok(RawExecOutput {
                columns: vec!["count".to_string()],
                rows: vec![json!({ "count": n })],
                affected_rows: None,
                message: format!("匹配 {} 条文档", n),
            })
        }
        "insertone" => {
            let doc = json_to_doc(cmd.get("document"))?;
            let res = coll
                .insert_one(doc)
                .await
                .map_err(|e| format!("MongoDB insertOne 失败: {}", e))?;
            Ok(RawExecOutput {
                columns: vec!["insertedId".to_string()],
                rows: vec![json!({ "insertedId": res.inserted_id.to_string() })],
                affected_rows: Some(1),
                message: "插入 1 条文档成功".to_string(),
            })
        }
        "updateone" => {
            let filter = json_to_doc(cmd.get("filter"))?;
            let update = json_to_doc(cmd.get("update"))?;
            let res = coll
                .update_one(filter, update)
                .await
                .map_err(|e| format!("MongoDB updateOne 失败: {}", e))?;
            Ok(RawExecOutput {
                columns: vec!["matched".to_string(), "modified".to_string()],
                rows: vec![json!({ "matched": res.matched_count, "modified": res.modified_count })],
                affected_rows: Some(res.modified_count),
                message: format!("匹配 {} 条，修改 {} 条", res.matched_count, res.modified_count),
            })
        }
        "updatemany" => {
            let filter = json_to_doc(cmd.get("filter"))?;
            let update = json_to_doc(cmd.get("update"))?;
            let res = coll
                .update_many(filter, update)
                .await
                .map_err(|e| format!("MongoDB updateMany 失败: {}", e))?;
            Ok(RawExecOutput {
                columns: vec!["matched".to_string(), "modified".to_string()],
                rows: vec![json!({ "matched": res.matched_count, "modified": res.modified_count })],
                affected_rows: Some(res.modified_count),
                message: format!("匹配 {} 条，修改 {} 条", res.matched_count, res.modified_count),
            })
        }
        "deleteone" => {
            let filter = json_to_doc(cmd.get("filter"))?;
            let res = coll
                .delete_one(filter)
                .await
                .map_err(|e| format!("MongoDB deleteOne 失败: {}", e))?;
            Ok(RawExecOutput {
                columns: vec!["deleted".to_string()],
                rows: vec![json!({ "deleted": res.deleted_count })],
                affected_rows: Some(res.deleted_count),
                message: format!("删除 {} 条文档", res.deleted_count),
            })
        }
        "deletemany" => {
            let filter = json_to_doc(cmd.get("filter"))?;
            let res = coll
                .delete_many(filter)
                .await
                .map_err(|e| format!("MongoDB deleteMany 失败: {}", e))?;
            Ok(RawExecOutput {
                columns: vec!["deleted".to_string()],
                rows: vec![json!({ "deleted": res.deleted_count })],
                affected_rows: Some(res.deleted_count),
                message: format!("删除 {} 条文档", res.deleted_count),
            })
        }
        "aggregate" => {
            let pipeline_arr = cmd
                .get("pipeline")
                .and_then(|v| v.as_array())
                .ok_or_else(|| "aggregate 需要 pipeline 数组".to_string())?;
            let mut pipeline = Vec::new();
            for item in pipeline_arr {
                pipeline.push(json_to_doc(Some(item))?);
            }
            let mut cursor = coll
                .aggregate(pipeline)
                .await
                .map_err(|e| format!("MongoDB aggregate 失败: {}", e))?;
            let mut rows = Vec::new();
            while let Some(d) = cursor.try_next().await.map_err(|e| e.to_string())? {
                rows.push(doc_to_json(d));
            }
            let columns = collect_columns(&rows);
            Ok(RawExecOutput {
                columns,
                message: format!("聚合返回 {} 条", rows.len()),
                rows,
                affected_rows: None,
            })
        }
        other => Err(format!("暂不支持的 MongoDB 操作: {}", other)),
    }
}

fn json_to_doc(v: Option<&Value>) -> Result<Document, String> {
    match v {
        None => Ok(doc! {}),
        Some(val) => bson::to_document(val).map_err(|e| format!("JSON 转 BSON 失败: {}", e)),
    }
}

fn doc_to_json(d: Document) -> Value {
    let mut map = serde_json::Map::new();
    for (k, v) in d {
        map.insert(k, v.into_relaxed_extjson());
    }
    Value::Object(map)
}

fn bson_type_name(v: &Bson) -> &'static str {
    match v {
        Bson::Double(_) => "double",
        Bson::String(_) => "string",
        Bson::Array(_) => "array",
        Bson::Document(_) => "object",
        Bson::Boolean(_) => "bool",
        Bson::Null => "null",
        Bson::Int32(_) => "int32",
        Bson::Int64(_) => "int64",
        Bson::DateTime(_) => "datetime",
        Bson::ObjectId(_) => "ObjectId",
        _ => "mixed",
    }
}

fn collect_columns(rows: &[Value]) -> Vec<String> {
    let mut cols = Vec::new();
    for row in rows.iter().take(10) {
        if let Value::Object(m) = row {
            for k in m.keys() {
                if !cols.contains(k) {
                    cols.push(k.clone());
                }
            }
        }
    }
    cols
}
