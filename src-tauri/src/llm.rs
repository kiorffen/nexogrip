use crate::models::{
    AiChatMessage, AiGenerateResponse, ConnectionProfile, DbKind, LlmProviderConfig, SchemaSummary,
};
use crate::security;
use reqwest::Client;
use serde_json::{json, Value};
use std::time::Duration;

fn build_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {}", e))
}

pub async fn test_llm_connection(config: &LlmProviderConfig, api_key: &str) -> Result<String, String> {
    let client = build_client()?;
    let url = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));
    let payload = json!({
        "model": config.model,
        "messages": [
            { "role": "user", "content": "请仅回复 OK" }
        ],
        "max_tokens": 8,
        "temperature": 0
    });

    let resp = client
        .post(url)
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("请求模型接口失败: {}", e))?;

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("接口返回错误 HTTP {}：{}", status, truncate(&text, 200)));
    }
    Ok(format!("模型连通成功（{}）", config.model))
}

pub async fn generate_action(
    config: &LlmProviderConfig,
    api_key: &str,
    prompt: &str,
    history: &[AiChatMessage],
    connections: &[ConnectionProfile],
    active_conn: Option<&ConnectionProfile>,
    schema: Option<&SchemaSummary>,
    read_only_mode: bool,
    default_limit: u32,
) -> Result<AiGenerateResponse, String> {
    let client = build_client()?;
    let url = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));

    let system_prompt = build_system_prompt(connections, active_conn, schema, read_only_mode, default_limit);
    let mut messages = vec![json!({ "role": "system", "content": system_prompt })];
    for h in history.iter().rev().take(6).rev() {
        messages.push(json!({ "role": h.role, "content": h.content }));
    }
    messages.push(json!({ "role": "user", "content": prompt }));

    let payload = json!({
        "model": config.model,
        "messages": messages,
        "temperature": 0.1
    });

    let resp = client
        .post(url)
        .bearer_auth(api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("调用大模型失败: {}", e))?;

    let status = resp.status();
    let body_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("大模型返回 HTTP {}：{}", status, truncate(&body_text, 240)));
    }

    let body: Value = serde_json::from_str(&body_text)
        .map_err(|e| format!("解析大模型响应 JSON 失败: {}", e))?;
    let content = body
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| "大模型响应缺少 message.content".to_string())?;

    let parsed = extract_json_object(content);
    let intent = parsed
        .get("intent")
        .and_then(|v| v.as_str())
        .unwrap_or("answer")
        .to_string();
    let target_connection_id = parsed
        .get("targetConnectionId")
        .or_else(|| parsed.get("target_connection_id"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let query = parsed
        .get("query")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_string());
    let explanation = parsed
        .get("explanation")
        .and_then(|v| v.as_str())
        .unwrap_or(content)
        .to_string();

    // 若返回了目标连接且与当前不同，用目标连接类型评估安全性；否则用当前连接
    let eval_kind = target_connection_id
        .as_deref()
        .and_then(|tid| connections.iter().find(|c| c.id == tid))
        .or(active_conn)
        .map(|c| &c.kind);

    let security = match (&query, eval_kind) {
        (Some(q), Some(kind)) => Some(security::evaluate_query(kind, q, read_only_mode, default_limit)),
        _ => None,
    };

    Ok(AiGenerateResponse {
        intent,
        target_connection_id,
        query,
        explanation,
        provider: config.provider.clone(),
        model: config.model.clone(),
        security,
    })
}

fn build_system_prompt(
    connections: &[ConnectionProfile],
    active_conn: Option<&ConnectionProfile>,
    schema: Option<&SchemaSummary>,
    read_only_mode: bool,
    default_limit: u32,
) -> String {
    let conn_lines: Vec<String> = connections
        .iter()
        .map(|c| format!("- id=\"{}\" name=\"{}\" kind=\"{}\" db=\"{}\"", c.id, c.name, c.kind.display_label(), c.database))
        .collect();
    let conn_block = if conn_lines.is_empty() {
        "（当前暂无已保存连接）".to_string()
    } else {
        conn_lines.join("\n")
    };

    let active_block = match active_conn {
        Some(c) => format!(
            "当前选中连接：id=\"{}\" name=\"{}\" kind=\"{}\" dialect=\"{}\" db=\"{}\"",
            c.id,
            c.name,
            c.kind.display_label(),
            c.kind.query_dialect(),
            c.database
        ),
        None => "当前未选中连接".to_string(),
    };

    let schema_block = match schema {
        Some(s) => {
            let db_list_note = if !s.available_databases.is_empty() {
                format!(
                    "当前数据库：{}；同实例可访问数据库：[{}]\n",
                    s.database,
                    s.available_databases.join(", ")
                )
            } else {
                String::new()
            };
            if s.objects.is_empty() {
                format!("{}（当前库暂无对象，若需查业务表可直接使用库名前缀或提醒用户切换左侧数据库）", db_list_note)
            } else {
                let lines: Vec<String> = s
                    .objects
                    .iter()
                    .take(40)
                    .map(|obj| {
                        let fields = obj
                            .fields
                            .iter()
                            .take(25)
                            .map(|f| format!("{}:{}", f.name, f.field_type))
                            .collect::<Vec<_>>()
                            .join(", ");
                        if fields.is_empty() {
                            format!("- {} ({})", obj.name, obj.meta)
                        } else {
                            format!("- {} ({}) [{}]", obj.name, obj.meta, fields)
                        }
                    })
                    .collect();
                format!("{}{}", db_list_note, lines.join("\n"))
            }
        }
        None => "（尚未加载 Schema 摘要）".to_string(),
    };

    let syntax_rules = match active_conn.map(|c| &c.kind) {
        Some(DbKind::Mysql) => format!("MySQL SQL，查询尽量加 LIMIT {}，表名必要时用反引号。", default_limit),
        Some(DbKind::Postgres) => format!("PostgreSQL SQL，查询尽量加 LIMIT {}，注意 schema 前缀。", default_limit),
        Some(DbKind::Redis) => "Redis 单行命令；严禁使用 KEYS *，枚举必须使用 SCAN 0 MATCH pattern COUNT 50。".to_string(),
        Some(DbKind::Mongo) => "MongoDB JSON 命令，格式示例：{\"op\":\"find\",\"collection\":\"xxx\",\"filter\":{},\"limit\":20}，支持 find/count/aggregate/insertOne/updateOne/updateMany/deleteOne/deleteMany。".to_string(),
        Some(DbKind::Elasticsearch) => "优先生成 ES|QL（如 FROM index | LIMIT 20），或单行 REST（如 GET /_cat/indices?format=json 或 POST /index/_search\\n{...}）。".to_string(),
        None => "若用户想连接某库，请设 intent 为 \"connect\" 并填 targetConnectionId。".to_string(),
    };

    format!(
        "你是 NexoGrip（macOS 多库 AI 客户端）的数据库助手。\n\
         请严格只返回一个 JSON 对象（不要用 Markdown 解释包裹，或只放单个 json 代码块）：\n\
         {{\"intent\":\"connect|query|answer\",\"targetConnectionId\":\"可选连接id或null\",\"query\":\"可执行语句或null\",\"explanation\":\"简洁中文说明\"}}\n\
         规则：\n\
         1. 当用户表达“连接/切换到某个数据库”时，intent 设为 \"connect\" 并从下方列表精确匹配 targetConnectionId，可顺带给一条预览查询。\n\
         2. 只允许生成单个清晰、可执行的语句。默认只读安全模式：{}。\n\
         3. {}\n\
         4. 绝不假造表名/字段名，优先使用下方 Schema 摘要中的真实名称。\n\
         \n\
         已保存连接（已脱敏，不含密码与主机地址）：\n{}\n\
         \n\
         {}\n\
         \n\
         蒸馏后的 Schema 摘要：\n{}",
        if read_only_mode { "当前已锁定为仅只读模式" } else { "读写安全模式（写操作必须由用户人工确认，禁止建议无 WHERE 删除/DROP/TRUNCATE/FLUSHALL）" },
        syntax_rules,
        conn_block,
        active_block,
        schema_block
    )
}

fn extract_json_object(raw: &str) -> Value {
    let trimmed = raw.trim();
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return v;
    }
    if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end > start {
                if let Ok(v) = serde_json::from_str::<Value>(&trimmed[start..=end]) {
                    return v;
                }
            }
        }
    }
    json!({
        "intent": "answer",
        "explanation": trimmed
    })
}

fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() > max_chars {
        s.chars().take(max_chars).collect::<String>() + "..."
    } else {
        s.to_string()
    }
}
