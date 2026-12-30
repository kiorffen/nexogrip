mod commands;
mod drivers;
mod env_import;
mod keychain;
mod llm;
mod models;
mod security;
mod storage;
mod vault;

use commands::AppState;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let storage = Arc::new(storage::Storage::init().expect("初始化 NexoGrip 本地存储失败"));
    let state = AppState {
        storage,
        schema_cache: Arc::new(Mutex::new(HashMap::new())),
    };

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::update_settings,
            commands::save_llm_provider,
            commands::test_llm_provider,
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::import_env_connections,
            commands::test_connection,
            commands::fetch_schema,
            commands::inspect_query_security,
            commands::execute_query,
            commands::ai_generate,
            commands::list_audits,
            commands::migrate_keychain_to_vault,
        ])
        .run(tauri::generate_context!())
        .expect("启动 NexoGrip 桌面应用失败");
}
