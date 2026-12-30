use crate::drivers;
use crate::env_import;
use crate::keychain;
use crate::llm;
use crate::models::{
    AiChatMessage, AiGenerateResponse, AppSettings, AuditEntry, ConnectionProfile, EnvImportResult,
    LlmProviderConfig, LlmProviderId, QueryResult, RiskLevel, SaveConnectionRequest, SchemaSummary,
    SecretBackend,
};
use crate::security;
use crate::storage::Storage;
use chrono::Utc;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tauri::State;
use tokio::sync::Mutex;
use uuid::Uuid;

pub struct AppState {
    pub storage: Arc<Storage>,
    pub schema_cache: Arc<Mutex<HashMap<String, SchemaSummary>>>,
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.storage.load_settings()
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    theme: Option<String>,
    read_only_mode: Option<bool>,
    active_provider: Option<LlmProviderId>,
    default_limit: Option<u32>,
    secret_backend: Option<SecretBackend>,
) -> Result<AppSettings, String> {
    let mut settings = state.storage.load_settings()?;
    if let Some(t) = theme {
        settings.theme = t;
    }
    if let Some(ro) = read_only_mode {
        settings.read_only_mode = ro;
    }
    if let Some(ap) = active_provider {
        settings.active_provider = ap;
    }
    if let Some(lim) = default_limit {
        settings.default_limit = lim.clamp(5, 500);
    }
    if let Some(sb) = secret_backend {
        settings.secret_backend = sb;
    }
    state.storage.save_settings(&settings)?;
    state.storage.load_settings()
}

#[tauri::command]
pub fn migrate_keychain_to_vault(state: State<'_, AppState>) -> Result<usize, String> {
    state.storage.migrate_keychain_to_vault()
}

#[tauri::command]
pub fn save_llm_provider(
    state: State<'_, AppState>,
    provider: LlmProviderId,
    base_url: String,
    model: String,
    api_key: Option<String>,
    set_active: bool,
) -> Result<AppSettings, String> {
    let mut settings = state.storage.load_settings()?;
    if let Some(cfg) = settings.providers.iter_mut().find(|p| p.provider == provider) {
        cfg.base_url = base_url.trim().to_string();
        cfg.model = model.trim().to_string();
    } else {
        settings.providers.push(LlmProviderConfig {
            provider: provider.clone(),
            base_url: base_url.trim().to_string(),
            model: model.trim().to_string(),
            has_api_key: false,
        });
    }
    if let Some(k) = api_key {
        let trimmed = k.trim();
        if trimmed.is_empty() {
            state.storage.delete_secret(provider.key_name())?;
            if let Some(cfg) = settings.providers.iter_mut().find(|p| p.provider == provider) {
                cfg.has_api_key = false;
            }
        } else {
            state.storage.set_secret(provider.key_name(), trimmed)?;
            if let Some(cfg) = settings.providers.iter_mut().find(|p| p.provider == provider) {
                cfg.has_api_key = true;
            }
        }
    }
    if set_active {
        settings.active_provider = provider;
    }
    state.storage.save_settings(&settings)?;
    state.storage.load_settings()
}

#[tauri::command]
pub async fn test_llm_provider(
    state: State<'_, AppState>,
    provider: LlmProviderId,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> Result<String, String> {
    let _ = &state;
    let key = match api_key.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(k) => k,
        None => state
            .storage
            .get_secret(provider.key_name())?
            .ok_or_else(|| "尚未配置该模型的 API Key".to_string())?,
    };
    let cfg = LlmProviderConfig {
        provider,
        base_url: base_url.trim().to_string(),
        model: model.trim().to_string(),
        has_api_key: true,
    };
    llm::test_llm_connection(&cfg, &key).await
}

#[tauri::command]
pub fn list_connections(state: State<'_, AppState>) -> Result<Vec<ConnectionProfile>, String> {
    state.storage.load_connections()
}

#[tauri::command]
pub fn save_connection(
    state: State<'_, AppState>,
    req: SaveConnectionRequest,
) -> Result<ConnectionProfile, String> {
    let mut list = state.storage.load_connections()?;
    let id = req.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let created_at = list
        .iter()
        .find(|c| c.id == id)
        .map(|c| c.created_at.clone())
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    let mut has_password = list
        .iter()
        .find(|c| c.id == id)
        .map(|c| c.has_password)
        .unwrap_or(false);

    if let Some(pw) = req.password {
        if pw.is_empty() {
            state.storage.delete_secret(&keychain::db_secret_key(&id))?;
            has_password = false;
        } else {
            state.storage.set_secret(&keychain::db_secret_key(&id), &pw)?;
            has_password = true;
        }
    }

    let profile = ConnectionProfile {
        id: id.clone(),
        name: req.name.trim().to_string(),
        kind: req.kind,
        host: req.host.trim().to_string(),
        port: req.port,
        username: req.username.trim().to_string(),
        database: req.database.trim().to_string(),
        extra: req.extra.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        has_password: state.storage.has_secret_fast(&keychain::db_secret_key(&id), has_password),
        created_at,
    };

    if let Some(idx) = list.iter().position(|c| c.id == id) {
        list[idx] = profile.clone();
    } else {
        list.push(profile.clone());
    }
    state.storage.save_connections(&list)?;
    Ok(profile)
}

#[tauri::command]
pub fn delete_connection(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut list = state.storage.load_connections()?;
    list.retain(|c| c.id != id);
    let _ = state.storage.delete_secret(&keychain::db_secret_key(&id));
    state.storage.save_connections(&list)
}

#[tauri::command]
pub fn import_env_connections(
    state: State<'_, AppState>,
    file_path: String,
) -> Result<EnvImportResult, String> {
    env_import::import_from_env_file(&state.storage, &file_path)
}

#[tauri::command]
pub async fn test_connection(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let profile = find_connection(&state.storage, &id)?;
    let pw = state.storage.get_secret(&keychain::db_secret_key(&profile.id))?;
    drivers::test_connection(&profile, pw).await
}

#[tauri::command]
pub async fn fetch_schema(
    state: State<'_, AppState>,
    id: String,
    database_override: Option<String>,
) -> Result<SchemaSummary, String> {
    let mut profile = find_connection(&state.storage, &id)?;
    if let Some(db) = database_override.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        profile.database = db;
    }
    let pw = state.storage.get_secret(&keychain::db_secret_key(&profile.id))?;
    let summary = drivers::fetch_schema(&profile, pw).await?;
    state
        .schema_cache
        .lock()
        .await
        .insert(id, summary.clone());
    Ok(summary)
}

#[tauri::command]
pub async fn inspect_query_security(
    state: State<'_, AppState>,
    connection_id: String,
    query: String,
    database_override: Option<String>,
) -> Result<crate::models::SecurityDecision, String> {
    let mut profile = find_connection(&state.storage, &connection_id)?;
    if let Some(db) = database_override.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        profile.database = db;
    }
    let settings = state.storage.load_settings()?;
    let mut decision = security::evaluate_query(&profile.kind, &query, settings.read_only_mode, settings.default_limit);
    if decision.level == RiskLevel::L3 && decision.allowed {
        let pw = state.storage.get_secret(&keychain::db_secret_key(&profile.id))?;
        decision.estimated_rows = drivers::estimate_rows(&profile, pw, &query).await;
    }
    Ok(decision)
}

#[tauri::command]
pub async fn execute_query(
    state: State<'_, AppState>,
    connection_id: String,
    query: String,
    confirmed: bool,
    database_override: Option<String>,
    source: Option<String>,
    override_confirm_text: Option<String>,
) -> Result<QueryResult, String> {
    let mut profile = find_connection(&state.storage, &connection_id)?;
    if let Some(db) = database_override.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        profile.database = db;
    }
    let settings = state.storage.load_settings()?;
    let mut decision = security::evaluate_query(&profile.kind, &query, settings.read_only_mode, settings.default_limit);
    let pw = state.storage.get_secret(&keychain::db_secret_key(&profile.id))?;
    let is_manual = source.as_deref().unwrap_or("manual") != "ai";
    let mut used_l4_override = false;

    if !decision.allowed {
        // 方案 A：仅「非只读锁 + 手动编辑器来源 + 口令精确匹配」才允许放行 L4
        let can_override = !settings.read_only_mode && is_manual && decision.level == RiskLevel::L4;
        let expected = decision.override_token.as_deref().unwrap_or("");
        let matched = can_override
            && !expected.is_empty()
            && override_confirm_text
                .as_deref()
                .map(|s| s.trim().eq_ignore_ascii_case(expected))
                .unwrap_or(false);

        if matched {
            used_l4_override = true;
            decision.allowed = true;
        } else {
            // AI 通道永远不暴露手动放行口令
            if !is_manual || settings.read_only_mode {
                decision.override_token = None;
            }
            state.storage.append_audit(
                &profile.name,
                profile.kind.display_label(),
                &format!("{:?}", decision.level),
                "BLOCKED",
                &query,
                None,
                Some(0),
            );
            return Ok(QueryResult {
                columns: vec![],
                rows: vec![],
                affected_rows: None,
                elapsed_ms: 0,
                message: decision.reason.clone(),
                security: decision,
                needs_confirmation: false,
                switched_database: None,
            });
        }
    }

    // 拦截并原生支持 SQL 的 USE <db>（避免 MySQL prepared statement 1295 报错，并同步前端库切换）
    if matches!(profile.kind, crate::models::DbKind::Mysql | crate::models::DbKind::Postgres) {
        if let Some(target_db) = parse_use_database(&query) {
            return Ok(QueryResult {
                columns: vec!["database".to_string()],
                rows: vec![serde_json::json!({ "database": target_db })],
                affected_rows: None,
                elapsed_ms: 0,
                message: format!("已切换当前数据库至 {}", target_db),
                security: decision,
                needs_confirmation: false,
                switched_database: Some(target_db),
            });
        }
    }

    if decision.requires_confirmation && !confirmed {
        decision.estimated_rows = drivers::estimate_rows(&profile, pw, &query).await;
        return Ok(QueryResult {
            columns: vec![],
            rows: vec![],
            affected_rows: None,
            elapsed_ms: 0,
            message: decision.reason.clone(),
            security: decision,
            needs_confirmation: true,
            switched_database: None,
        });
    }

    let exec_query = if decision.level == RiskLevel::L2 && !decision.sanitized_query.is_empty() {
        &decision.sanitized_query
    } else {
        &query
    };

    let started = Instant::now();
    match drivers::execute_raw(&profile, pw, exec_query).await {
        Ok(out) => {
            let elapsed = started.elapsed().as_millis() as u64;
            // 仅在写操作（L3）或 L4 人工越权放行时记审计，避免常规只读浏览刷屏
            if decision.level >= RiskLevel::L3 {
                state.storage.append_audit(
                    &profile.name,
                    profile.kind.display_label(),
                    &format!("{:?}", decision.level),
                    if used_l4_override { "OVERRIDE_OK" } else { "OK" },
                    exec_query,
                    out.affected_rows.map(|v| v as i64),
                    Some(elapsed as i64),
                );
            }
            Ok(QueryResult {
                columns: out.columns,
                rows: out.rows,
                affected_rows: out.affected_rows,
                elapsed_ms: elapsed,
                message: out.message,
                security: decision,
                needs_confirmation: false,
                switched_database: None,
            })
        }
        Err(err) => {
            let elapsed = started.elapsed().as_millis() as u64;
            state.storage.append_audit(
                &profile.name,
                profile.kind.display_label(),
                &format!("{:?}", decision.level),
                "ERROR",
                exec_query,
                None,
                Some(elapsed as i64),
            );
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn ai_generate(
    state: State<'_, AppState>,
    connection_id: Option<String>,
    prompt: String,
    history: Vec<AiChatMessage>,
) -> Result<AiGenerateResponse, String> {
    let settings = state.storage.load_settings()?;
    let cfg = settings
        .providers
        .iter()
        .find(|p| p.provider == settings.active_provider)
        .ok_or_else(|| "未找到当前激活的模型供应商配置".to_string())?;
    let api_key = state
        .storage
        .get_secret(cfg.provider.key_name())?
        .ok_or_else(|| format!("尚未为 {:?} 配置 API Key，请先点击顶栏 Key 图标配置。", cfg.provider))?;

    let connections = state.storage.load_connections()?;
    let active_conn = connection_id
        .as_deref()
        .and_then(|id| connections.iter().find(|c| c.id == id));

    let schema_cache = state.schema_cache.lock().await;
    let schema = connection_id.as_deref().and_then(|id| schema_cache.get(id));

    llm::generate_action(
        cfg,
        &api_key,
        &prompt,
        &history,
        &connections,
        active_conn,
        schema,
        settings.read_only_mode,
        settings.default_limit,
    )
    .await
}

#[tauri::command]
pub fn list_audits(state: State<'_, AppState>, limit: Option<usize>) -> Result<Vec<AuditEntry>, String> {
    state.storage.list_audits(limit.unwrap_or(80))
}

fn find_connection(storage: &Storage, id: &str) -> Result<ConnectionProfile, String> {
    storage
        .load_connections()?
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| "未找到指定的数据库连接".to_string())
}

fn parse_use_database(query: &str) -> Option<String> {
    let re = regex::Regex::new(r#"(?is)^\s*use\s+[`"']?([A-Za-z0-9_$-]+)[`"']?\s*;?\s*$"#).ok()?;
    let cap = re.captures(query)?;
    Some(cap[1].to_string())
}
