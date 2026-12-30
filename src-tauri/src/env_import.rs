use crate::keychain;
use crate::models::{ConnectionProfile, DbKind, EnvImportResult};
use crate::storage::Storage;
use chrono::Utc;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use url::Url;
use uuid::Uuid;

/// 从用户提供的 .env / env.sh 文件导入数据库连接（密码直接写入 macOS Keychain，绝不落盘明文）
pub fn import_from_env_file(storage: &Storage, file_path: &str) -> Result<EnvImportResult, String> {
    let expanded = expand_tilde(file_path.trim());
    let path = Path::new(&expanded);
    if !path.exists() {
        return Err(format!("文件不存在: {}", file_path));
    }
    let content = fs::read_to_string(path).map_err(|e| format!("读取环境文件失败: {}", e))?;
    let vars = parse_env_vars(&content);

    let mut existing = storage.load_connections()?;
    let mut imported = Vec::new();
    let mut skipped = Vec::new();

    // 按 URL 变量依次识别
    let candidates: Vec<(&str, DbKind, &str, u16)> = vec![
        ("MYSQL_URL", DbKind::Mysql, "MySQL", 3306),
        ("POSTGRES_URL", DbKind::Postgres, "PostgreSQL", 5432),
        ("POSTGRESQL_URL", DbKind::Postgres, "PostgreSQL", 5432),
        ("REDIS_URL", DbKind::Redis, "Redis", 6379),
        ("MONGO_URL", DbKind::Mongo, "MongoDB", 27017),
        ("MONGODB_URL", DbKind::Mongo, "MongoDB", 27017),
        ("ELASTICSEARCH_URL", DbKind::Elasticsearch, "Elasticsearch", 9200),
        ("ES_URL", DbKind::Elasticsearch, "Elasticsearch", 9200),
    ];

    for (key, kind, label, default_port) in candidates {
        if let Some(raw_url) = vars.get(key) {
            if let Some((profile, password)) = parse_connection_url(raw_url, kind.clone(), label, default_port, &vars) {
                if let Some(idx) = existing.iter().position(|c| {
                    c.kind == profile.kind && c.host == profile.host && c.port == profile.port && c.database == profile.database
                }) {
                    if let Some(pw) = password.filter(|s| !s.is_empty()) {
                        keychain::set_secret(&keychain::db_secret_key(&existing[idx].id), &pw)?;
                        existing[idx].has_password = true;
                    }
                    skipped.push(format!("{}（已存在，已刷新凭据）", profile.name));
                } else {
                    if let Some(pw) = password.filter(|s| !s.is_empty()) {
                        keychain::set_secret(&keychain::db_secret_key(&profile.id), &pw)?;
                    }
                    let mut p = profile;
                    p.has_password = keychain::has_secret(&keychain::db_secret_key(&p.id));
                    existing.push(p.clone());
                    imported.push(p);
                }
            }
        }
    }

    // 兜底识别常见 dbstack 分离变量（例如仅提供 REDIS_PASSWORD 或未配置 ES_URL）
    if !existing.iter().any(|c| c.kind == DbKind::Elasticsearch)
        && (vars.contains_key("ES_HOST") || vars.contains_key("ELASTICSEARCH_HOST") || vars.contains_key("MYSQL_URL"))
    {
        let host = vars
            .get("ELASTICSEARCH_HOST")
            .or_else(|| vars.get("ES_HOST"))
            .cloned()
            .unwrap_or_else(|| "127.0.0.1".to_string());
        let port = vars
            .get("ELASTICSEARCH_PORT")
            .or_else(|| vars.get("ES_PORT"))
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(9200);
        let profile = ConnectionProfile {
            id: Uuid::new_v4().to_string(),
            name: "es-local".to_string(),
            kind: DbKind::Elasticsearch,
            host,
            port,
            username: String::new(),
            database: String::new(),
            extra: None,
            has_password: false,
            created_at: Utc::now().to_rfc3339(),
        };
        existing.push(profile.clone());
        imported.push(profile);
    }

    storage.save_connections(&existing)?;
    Ok(EnvImportResult { imported, skipped })
}

fn expand_tilde(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest).to_string_lossy().to_string();
        }
    }
    path.to_string()
}

fn parse_env_vars(content: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let pair_re = regex::Regex::new(r#"([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|[^\s]+)"#).unwrap();
    for line in content.lines() {
        let mut s = line.trim();
        if s.is_empty() || s.starts_with('#') {
            continue;
        }
        if let Some(stripped) = s.strip_prefix("export ") {
            s = stripped.trim();
        }
        for cap in pair_re.captures_iter(s) {
            let key = cap[1].to_string();
            let mut val = cap[2].to_string();
            if (val.starts_with('"') && val.ends_with('"')) || (val.starts_with('\'') && val.ends_with('\'')) {
                val = val[1..val.len() - 1].to_string();
                let resolved = if cap[2].starts_with('\'') {
                    val
                } else {
                    resolve_placeholders(&val, &map)
                };
                map.insert(key, resolved);
            } else {
                let resolved = resolve_placeholders(&val, &map);
                map.insert(key, resolved);
            }
        }
    }
    map
}

fn resolve_placeholders(val: &str, vars: &HashMap<String, String>) -> String {
    let mut out = val.to_string();
    for (k, v) in vars {
        out = out.replace(&format!("${{{}}}", k), v);
        out = out.replace(&format!("${}", k), v);
    }
    out
}

fn parse_connection_url(
    raw: &str,
    kind: DbKind,
    label: &str,
    default_port: u16,
    vars: &HashMap<String, String>,
) -> Option<(ConnectionProfile, Option<String>)> {
    // 兼容 MySQL 的 mysql:// 与 pymysql 等前缀
    let normalized = raw
        .replace("mysql+pymysql://", "mysql://")
        .replace("postgresql+psycopg://", "postgres://")
        .replace("postgresql://", "postgres://");

    let url = Url::parse(&normalized).ok()?;
    let host = url.host_str().unwrap_or("127.0.0.1").to_string();
    let port = url.port().unwrap_or(default_port);
    let username = url.username().to_string();
    let password = url
        .password()
        .map(|s| urlencoding_decode(s))
        .or_else(|| match kind {
            DbKind::Redis => vars.get("REDIS_PASSWORD").cloned(),
            _ => None,
        });

    let raw_db = url.path().trim_start_matches('/').to_string();
    let database = match kind {
        DbKind::Redis if raw_db.is_empty() => "0".to_string(),
        DbKind::Mongo if raw_db.is_empty() => "admin".to_string(),
        _ => raw_db,
    };

    let extra = url.query().map(|q| q.to_string());
    let name = format!("{}-{}", label.to_lowercase(), port);

    Some((
        ConnectionProfile {
            id: Uuid::new_v4().to_string(),
            name,
            kind,
            host,
            port,
            username,
            database,
            extra,
            has_password: false,
            created_at: Utc::now().to_rfc3339(),
        },
        password,
    ))
}

fn urlencoding_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_multi_assignment_export_lines() {
        let sample = r#"
export REDIS_HOST=127.0.0.1 REDIS_PORT=6379 REDIS_PASSWORD='abc$123'
export REDIS_URL="redis://:$REDIS_PASSWORD@127.0.0.1:6379/0"
export MYSQL_USER=app MYSQL_PASSWORD='pw1' MYSQL_DATABASE=app
export MYSQL_URL="mysql://$MYSQL_USER:$MYSQL_PASSWORD@127.0.0.1:3306/$MYSQL_DATABASE"
export ES_URL="http://127.0.0.1:9200"
"#;
        let vars = parse_env_vars(sample);
        assert_eq!(vars.get("REDIS_PASSWORD").map(String::as_str), Some("abc$123"));
        assert_eq!(vars.get("REDIS_URL").map(String::as_str), Some("redis://:abc$123@127.0.0.1:6379/0"));
        assert_eq!(vars.get("MYSQL_URL").map(String::as_str), Some("mysql://app:pw1@127.0.0.1:3306/app"));
        assert_eq!(vars.get("ES_URL").map(String::as_str), Some("http://127.0.0.1:9200"));
    }
}
