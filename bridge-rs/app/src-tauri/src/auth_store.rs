//! The account token, kept in Windows Credential Manager. The password is never stored.

use std::sync::Mutex;

pub trait TokenStore: Send + Sync {
    fn get(&self) -> Option<String>;
    fn set(&self, token: &str) -> Result<(), String>;
    fn clear(&self);
}

pub struct KeyringStore {
    service: String,
}

impl KeyringStore {
    pub fn new(service: &str) -> Self {
        Self { service: service.into() }
    }

    fn entry(&self) -> Option<keyring::Entry> {
        keyring::Entry::new(&self.service, "token").ok()
    }
}

impl TokenStore for KeyringStore {
    fn get(&self) -> Option<String> {
        self.entry()?.get_password().ok()
    }

    fn set(&self, token: &str) -> Result<(), String> {
        self.entry().ok_or("Gestionnaire d'identification indisponible")?.set_password(token).map_err(|e| e.to_string())
    }

    fn clear(&self) {
        if let Some(e) = self.entry() {
            let _ = e.delete_credential();
        }
    }
}

#[derive(Default)]
pub struct MemoryStore(Mutex<Option<String>>);

impl TokenStore for MemoryStore {
    fn get(&self) -> Option<String> {
        self.0.lock().unwrap().clone()
    }

    fn set(&self, token: &str) -> Result<(), String> {
        *self.0.lock().unwrap() = Some(token.into());
        Ok(())
    }

    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_roundtrip() {
        let s = MemoryStore::default();
        assert_eq!(s.get(), None);
        s.set("jwt").unwrap();
        assert_eq!(s.get().as_deref(), Some("jwt"));
        s.clear();
        assert_eq!(s.get(), None);
    }

    /// Touches the real Windows credential store: run by hand.
    #[test]
    #[ignore]
    fn keyring_store_roundtrip() {
        let s = KeyringStore::new("nmfs-bridge-test");
        s.set("jwt").unwrap();
        assert_eq!(s.get().as_deref(), Some("jwt"));
        s.clear();
        assert_eq!(s.get(), None);
    }
}
