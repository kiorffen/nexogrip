use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DbKind {
    Mysql,
    Postgres,
    Redis,
    Mongo,
    Elasticsearch,
}

impl DbKind {
    pub fn display_label(&self) -> &'static str {
        match self {
            DbKind::Mysql => "MySQL",
            DbKind::Postgres => "PostgreSQL",
            DbKind::Redis => "Redis",
            DbKind::Mongo => "MongoDB",
            DbKind::Elasticsearch => "Elasticsearch",
        }
    }

    pub fn query_dialect(&self) -> &'static str {
        match self {
            DbKind::Mysql => "SQL · MySQL",
            DbKind::Postgres => "SQL · PostgreSQL",
            DbKind::Redis => "CMD · Redis",
            DbKind::Mongo => "JSON · MongoDB",
            DbKind::Elasticsearch => "ES|QL / REST · ES",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LlmProviderId {
    Deepseek,
    Kimi,
    Glm,
    Qwen,
}

impl LlmProviderId {
    pub fn default_base_url(&self) -> &'static str {
        match self {
            LlmProviderId::Deepseek => "https://api.deepseek.com/v1",
            LlmProviderId::Kimi => "https://api.moonshot.cn/v1",
            LlmProviderId::Glm => "https://open.bigmodel.cn/api/paas/v4",
            LlmProviderId::Qwen => "https://dashscope.aliyuncs.com/compatible-mode/v1",
        }
    }

    pub fn default_model(&self) -> &'static str {
        match self {
            LlmProviderId::Deepseek => "deepseek-flash",
            LlmProviderId::Kimi => "kimi-k3.2-flash",
            LlmProviderId::Glm => "glm-5.3-flash",
            LlmProviderId::Qwen => "qwen3.6-plus",
        }
    }

    pub fn key_name(&self) -> &'static str {
        match self {
            LlmProviderId::Deepseek => "llm:deepseek",
            LlmProviderId::Kimi => "llm:kimi",
            LlmProviderId::Glm => "llm:glm",
            LlmProviderId::Qwen => "llm:qwen",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub enum RiskLevel {
    L0,
    L1,
    L2,
    L3,
    L4,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
    pub id: String,
    pub name: String,
    pub kind: DbKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub database: String,
    /// 可选附加选项（例如 Mongo authSource、Redis db index 等）
    pub extra: Option<String>,
    /// 仅前端显示用：是否存在 Keychain 密码
    #[serde(default)]
    pub has_password: bool,
    pub created_at: String,
}

impl ConnectionProfile {
    /// 生成脱敏展示 URI（绝不含密码）
    #[allow(dead_code)]
    pub fn masked_uri(&self) -> String {
        let user_part = if self.username.is_empty() {
            String::new()
        } else {
            format!("{}@", self.username)
        };
        match self.kind {
            DbKind::Mysql => format!("mysql://{}{}:{}/{}", user_part, self.host, self.port, self.database),
            DbKind::Postgres => format!("postgres://{}{}:{}/{}", user_part, self.host, self.port, self.database),
            DbKind::Redis => {
                let db_idx = if self.database.is_empty() { "0" } else { &self.database };
                format!("redis://{}{}:{}/{}", user_part, self.host, self.port, db_idx)
            }
            DbKind::Mongo => {
                let db = if self.database.is_empty() { "admin" } else { &self.database };
                format!("mongodb://{}{}:{}/{}", user_part, self.host, self.port, db)
            }
            DbKind::Elasticsearch => format!("http://{}:{}/{}", self.host, self.port, self.database),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveConnectionRequest {
    pub id: Option<String>,
    pub name: String,
    pub kind: DbKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub database: String,
    pub extra: Option<String>,
    /// 若为 Some("") 则清空；Some(non_empty) 则更新到 Keychain；None 则保持原有
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaField {
    pub name: String,
    pub field_type: String,
    pub nullable: bool,
    pub is_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaObject {
    pub name: String,
    pub object_type: String,
    pub meta: String,
    pub fields: Vec<SchemaField>,
    pub sample_query: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaSummary {
    pub connection_id: String,
    pub kind: DbKind,
    pub database: String,
    #[serde(default)]
    pub available_databases: Vec<String>,
    pub objects: Vec<SchemaObject>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityDecision {
    pub level: RiskLevel,
    pub allowed: bool,
    pub requires_confirmation: bool,
    pub rule: String,
    pub reason: String,
    /// 可选安全改写建议（如自动补 LIMIT）
    pub sanitized_query: String,
    /// 预计影响行数（若完成预检）
    pub estimated_rows: Option<i64>,
    /// 手动执行 L4 高危操作时的二次确认口令（如目标表名或 CONFIRM）；仅 manual 通道有效
    #[serde(default)]
    pub override_token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    pub affected_rows: Option<u64>,
    pub elapsed_ms: u64,
    pub message: String,
    pub security: SecurityDecision,
    pub needs_confirmation: bool,
    #[serde(default)]
    pub switched_database: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmProviderConfig {
    pub provider: LlmProviderId,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub has_api_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SecretBackend {
    Vault,
    Keychain,
}

impl Default for SecretBackend {
    fn default() -> Self {
        SecretBackend::Vault
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub theme: String,
    pub read_only_mode: bool,
    pub active_provider: LlmProviderId,
    pub providers: Vec<LlmProviderConfig>,
    pub default_limit: u32,
    #[serde(default)]
    pub secret_backend: SecretBackend,
}

impl Default for AppSettings {
    fn default() -> Self {
        let providers = vec![
            LlmProviderId::Deepseek,
            LlmProviderId::Kimi,
            LlmProviderId::Glm,
            LlmProviderId::Qwen,
        ]
        .into_iter()
        .map(|provider| LlmProviderConfig {
            base_url: provider.default_base_url().to_string(),
            model: provider.default_model().to_string(),
            provider,
            has_api_key: false,
        })
        .collect();

        Self {
            theme: "slate-teal".to_string(),
            read_only_mode: false,
            active_provider: LlmProviderId::Deepseek,
            providers,
            default_limit: 50,
            secret_backend: SecretBackend::Vault,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiGenerateResponse {
    /// "connect" | "query" | "answer"
    pub intent: String,
    pub target_connection_id: Option<String>,
    pub query: Option<String>,
    pub explanation: String,
    pub provider: LlmProviderId,
    pub model: String,
    pub security: Option<SecurityDecision>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub id: i64,
    pub created_at: String,
    pub connection_name: String,
    pub kind: String,
    pub risk_level: String,
    pub status: String,
    pub query_preview: String,
    pub affected_rows: Option<i64>,
    pub elapsed_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvImportResult {
    pub imported: Vec<ConnectionProfile>,
    pub skipped: Vec<String>,
}
