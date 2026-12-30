use crate::keychain;
use crate::models::{AppSettings, AuditEntry, ConnectionProfile};
use chrono::Utc;
use rusqlite::{params, Connection};
use std::fs;
use std::path::PathBuf;

pub struct Storage {
    dir: PathBuf,
}

impl Storage {
    pub fn init() -> Result<Self, String> {
        let base = dirs::data_local_dir().ok_or_else(|| "无法定位本地应用数据目录".to_string())?;
        let dir = base.join("com.nexogrip.app");
        fs::create_dir_all(&dir).map_err(|e| format!("创建配置目录失败: {}", e))?;

        let storage = Self { dir };
        storage.init_audit_db()?;
        Ok(storage)
    }

    fn connections_path(&self) -> PathBuf {
        self.dir.join("connections.json")
    }

    fn settings_path(&self) -> PathBuf {
        self.dir.join("settings.json")
    }

    fn audit_db_path(&self) -> PathBuf {
        self.dir.join("audit.db")
    }

    fn init_audit_db(&self) -> Result<(), String> {
        let conn = Connection::open(self.audit_db_path())
            .map_err(|e| format!("打开审计数据库失败: {}", e))?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                connection_name TEXT NOT NULL,
                kind TEXT NOT NULL,
                risk_level TEXT NOT NULL,
                status TEXT NOT NULL,
                query_preview TEXT NOT NULL,
                affected_rows INTEGER,
                elapsed_ms INTEGER
            )",
            [],
        )
        .map_err(|e| format!("初始化审计表失败: {}", e))?;
        Ok(())
    }

    pub fn load_connections(&self) -> Result<Vec<ConnectionProfile>, String> {
        let path = self.connections_path();
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&path).map_err(|e| format!("读取连接配置失败: {}", e))?;
        let mut items: Vec<ConnectionProfile> =
            serde_json::from_str(&raw).map_err(|e| format!("解析连接配置失败: {}", e))?;
        for item in &mut items {
            item.has_password = keychain::has_secret(&keychain::db_secret_key(&item.id));
        }
        Ok(items)
    }

    pub fn save_connections(&self, items: &[ConnectionProfile]) -> Result<(), String> {
        let raw = serde_json::to_string_pretty(items)
            .map_err(|e| format!("序列化连接配置失败: {}", e))?;
        fs::write(self.connections_path(), raw).map_err(|e| format!("写入连接配置失败: {}", e))
    }

    pub fn load_settings(&self) -> Result<AppSettings, String> {
        let path = self.settings_path();
        let mut settings = if path.exists() {
            let raw = fs::read_to_string(&path).map_err(|e| format!("读取设置失败: {}", e))?;
            serde_json::from_str::<AppSettings>(&raw).unwrap_or_default()
        } else {
            AppSettings::default()
        };

        // 确保 4 家预设供应商始终存在
        let defaults = AppSettings::default();
        for def_p in defaults.providers {
            if !settings.providers.iter().any(|p| p.provider == def_p.provider) {
                settings.providers.push(def_p);
            }
        }
        for p in &mut settings.providers {
            p.has_api_key = keychain::has_secret(p.provider.key_name());
        }
        Ok(settings)
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), String> {
        let raw = serde_json::to_string_pretty(settings)
            .map_err(|e| format!("序列化设置失败: {}", e))?;
        fs::write(self.settings_path(), raw).map_err(|e| format!("写入设置失败: {}", e))
    }

    pub fn append_audit(
        &self,
        connection_name: &str,
        kind: &str,
        risk_level: &str,
        status: &str,
        query: &str,
        affected_rows: Option<i64>,
        elapsed_ms: Option<i64>,
    ) {
        let preview = sanitize_audit_preview(query);
        if let Ok(conn) = Connection::open(self.audit_db_path()) {
            let _ = conn.execute(
                "INSERT INTO audit_logs (created_at, connection_name, kind, risk_level, status, query_preview, affected_rows, elapsed_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    Utc::now().to_rfc3339(),
                    connection_name,
                    kind,
                    risk_level,
                    status,
                    preview,
                    affected_rows,
                    elapsed_ms
                ],
            );
        }
    }

    pub fn list_audits(&self, limit: usize) -> Result<Vec<AuditEntry>, String> {
        let conn = Connection::open(self.audit_db_path())
            .map_err(|e| format!("打开审计数据库失败: {}", e))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, created_at, connection_name, kind, risk_level, status, query_preview, affected_rows, elapsed_ms
                 FROM audit_logs ORDER BY id DESC LIMIT ?1",
            )
            .map_err(|e| format!("查询审计日志失败: {}", e))?;
        let rows = stmt
            .query_map(params![limit as i64], |row| {
                Ok(AuditEntry {
                    id: row.get(0)?,
                    created_at: row.get(1)?,
                    connection_name: row.get(2)?,
                    kind: row.get(3)?,
                    risk_level: row.get(4)?,
                    status: row.get(5)?,
                    query_preview: row.get(6)?,
                    affected_rows: row.get(7)?,
                    elapsed_ms: row.get(8)?,
                })
            })
            .map_err(|e| format!("读取审计记录失败: {}", e))?;

        let mut list = Vec::new();
        for item in rows.flatten() {
            list.push(item);
        }
        Ok(list)
    }
}

fn sanitize_audit_preview(query: &str) -> String {
    let trimmed = query.replace('\n', " ");
    let compact: String = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.chars().count() > 260 {
        compact.chars().take(260).collect::<String>() + "..."
    } else {
        compact
    }
}
