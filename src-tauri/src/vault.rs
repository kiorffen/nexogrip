use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::RngCore;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

/// 本地 AES-256-GCM 加密保险箱（0600 仅本人可读权限，解决未签名 macOS 应用每次更新反复弹 Keychain 密码框问题）
pub struct LocalVault {
    vault_path: PathBuf,
    key_path: PathBuf,
}

impl LocalVault {
    pub fn new(app_dir: &PathBuf) -> Self {
        Self {
            vault_path: app_dir.join("vault.enc"),
            key_path: app_dir.join("vault.key"),
        }
    }

    fn load_or_create_key(&self) -> Result<[u8; 32], String> {
        let salt = if self.key_path.exists() {
            fs::read(&self.key_path).map_err(|e| format!("读取保险箱主密钥失败: {}", e))?
        } else {
            let mut raw = [0u8; 32];
            rand::thread_rng().fill_bytes(&mut raw);
            fs::write(&self.key_path, raw).map_err(|e| format!("创建保险箱主密钥失败: {}", e))?;
            set_owner_only(&self.key_path);
            raw.to_vec()
        };

        // 结合主随机密钥与应用标识做 SHA-256 派生
        let mut hasher = Sha256::new();
        hasher.update(b"nexogrip-local-vault-v1");
        hasher.update(&salt);
        if let Ok(user) = std::env::var("USER") {
            hasher.update(user.as_bytes());
        }
        let digest = hasher.finalize();
        let mut key = [0u8; 32];
        key.copy_from_slice(&digest);
        Ok(key)
    }

    fn load_map(&self) -> Result<BTreeMap<String, String>, String> {
        if !self.vault_path.exists() {
            return Ok(BTreeMap::new());
        }
        let blob = fs::read(&self.vault_path).map_err(|e| format!("读取加密保险箱失败: {}", e))?;
        if blob.len() < 12 + 16 {
            return Err("加密保险箱文件损坏".to_string());
        }
        let key = self.load_or_create_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("初始化加密器失败: {}", e))?;
        let nonce = Nonce::from_slice(&blob[..12]);
        let plain = cipher
            .decrypt(nonce, &blob[12..])
            .map_err(|_| "解密本地保险箱失败（可能更换了系统用户或密钥文件）".to_string())?;
        serde_json::from_slice(&plain).map_err(|e| format!("解析保险箱数据失败: {}", e))
    }

    fn save_map(&self, map: &BTreeMap<String, String>) -> Result<(), String> {
        let key = self.load_or_create_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("初始化加密器失败: {}", e))?;
        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let plain = serde_json::to_vec(map).map_err(|e| format!("序列化保险箱数据失败: {}", e))?;
        let ct = cipher
            .encrypt(nonce, plain.as_ref())
            .map_err(|_| "加密保险箱数据失败".to_string())?;

        let mut blob = Vec::with_capacity(12 + ct.len());
        blob.extend_from_slice(&nonce_bytes);
        blob.extend_from_slice(&ct);
        fs::write(&self.vault_path, blob).map_err(|e| format!("写入加密保险箱失败: {}", e))?;
        set_owner_only(&self.vault_path);
        Ok(())
    }

    pub fn set(&self, account: &str, value: &str) -> Result<(), String> {
        let mut map = self.load_map()?;
        map.insert(account.to_string(), value.to_string());
        self.save_map(&map)
    }

    pub fn get(&self, account: &str) -> Result<Option<String>, String> {
        let map = self.load_map()?;
        Ok(map.get(account).cloned().filter(|s| !s.is_empty()))
    }

    pub fn delete(&self, account: &str) -> Result<(), String> {
        let mut map = self.load_map()?;
        if map.remove(account).is_some() {
            self.save_map(&map)?;
        }
        Ok(())
    }

    pub fn has(&self, account: &str) -> bool {
        self.get(account).ok().flatten().is_some()
    }
}

#[cfg(unix)]
fn set_owner_only(path: &PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = fs::metadata(path) {
        let mut perms = meta.permissions();
        perms.set_mode(0o600);
        let _ = fs::set_permissions(path, perms);
    }
}

#[cfg(not(unix))]
fn set_owner_only(_path: &PathBuf) {}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn encrypts_roundtrips_and_deletes_secrets() {
        let dir = std::env::temp_dir().join(format!("nexogrip-vault-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let vault = LocalVault::new(&dir);

        vault.set("llm:deepseek", "sk-test-placeholder").unwrap();
        assert!(vault.has("llm:deepseek"));
        assert_eq!(vault.get("llm:deepseek").unwrap().as_deref(), Some("sk-test-placeholder"));

        // 确认磁盘文件不是明文
        let raw = fs::read(dir.join("vault.enc")).unwrap();
        let raw_str = String::from_utf8_lossy(&raw);
        assert!(!raw_str.contains("sk-test-placeholder"));

        vault.delete("llm:deepseek").unwrap();
        assert!(!vault.has("llm:deepseek"));
        let _ = fs::remove_dir_all(&dir);
    }
}
