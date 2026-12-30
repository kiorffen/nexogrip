use keyring::Entry;

const SERVICE_NAME: &str = "com.nexogrip.app";

fn entry_for(account: &str) -> Result<Entry, String> {
    Entry::new(SERVICE_NAME, account).map_err(|e| format!("初始化钥匙串条目失败: {}", e))
}

pub fn set_secret(account: &str, value: &str) -> Result<(), String> {
    let entry = entry_for(account)?;
    entry
        .set_password(value)
        .map_err(|e| format!("写入 macOS 钥匙串失败: {}", e))
}

pub fn get_secret(account: &str) -> Result<Option<String>, String> {
    let entry = entry_for(account)?;
    match entry.get_password() {
        Ok(v) => {
            if v.is_empty() {
                Ok(None)
            } else {
                Ok(Some(v))
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("读取 macOS 钥匙串失败: {}", e)),
    }
}

pub fn delete_secret(account: &str) -> Result<(), String> {
    let entry = entry_for(account)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("删除 macOS 钥匙串条目失败: {}", e)),
    }
}

#[allow(dead_code)]
pub fn has_secret(account: &str) -> bool {
    get_secret(account).ok().flatten().is_some()
}

pub fn db_secret_key(connection_id: &str) -> String {
    format!("db:{}", connection_id)
}
