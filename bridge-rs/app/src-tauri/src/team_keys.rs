//! Who this PC is in the team races, and how to enter the last one. All of it is secret: it stays
//! in Windows Credential Manager.

use crate::auth_store::TokenStore;
use crate::team::{Entry, new_secret};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct TeamKeys {
    /// This PC's key.
    #[serde(with = "text")]
    pub key: [u8; 32],
    /// In the code of the races this PC hosts.
    #[serde(with = "text")]
    pub secret: [u8; 16],
    /// Signs the tokens of the races this PC hosts.
    #[serde(with = "text")]
    pub jwt: [u8; 32],
    /// The last race joined at another PC.
    pub joined: Option<Joined>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Joined {
    pub code: String,
    pub entry: Entry,
}

impl TeamKeys {
    /// Made the first time.
    pub fn load(store: &dyn TokenStore) -> Result<TeamKeys, String> {
        if let Some(keys) = store.get().and_then(|s| serde_json::from_str(&s).ok()) {
            return Ok(keys);
        }
        let keys = TeamKeys { key: new_secret()?, secret: new_secret()?, jwt: new_secret()?, joined: None };
        keys.save(store)?;
        Ok(keys)
    }

    pub fn save(&self, store: &dyn TokenStore) -> Result<(), String> {
        store.set(&serde_json::to_string(self).expect("keys serialize")).map_err(|e| format!("Impossible de garder les clés de l'équipe : {e}"))
    }
}

/// Short: Windows keeps 1280 characters at most.
mod text {
    use data_encoding::BASE64;
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub fn serialize<const N: usize, S: Serializer>(v: &[u8; N], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&BASE64.encode(v))
    }

    pub fn deserialize<'d, const N: usize, D: Deserializer<'d>>(d: D) -> Result<[u8; N], D::Error> {
        let bytes = BASE64.decode(String::deserialize(d)?.as_bytes()).map_err(D::Error::custom)?;
        bytes.try_into().map_err(|_| D::Error::custom("wrong length"))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth_store::MemoryStore;
    use fbt_server::embedded::Pass;

    #[test]
    fn keys_are_kept_and_fit_in_windows() {
        let store = MemoryStore::default();
        let mut keys = TeamKeys::load(&store).unwrap();
        assert!(keys.key != keys.jwt && keys.joined.is_none());
        let name = "É".repeat(32);
        let entry = Entry { host: name.clone(), pass: Pass { token: "x".repeat(260), username: name, team_id: "equipe".into() } };
        keys.joined = Some(Joined { code: "EQUIPE-".to_string() + &"x".repeat(140), entry: entry.clone() });
        keys.save(&store).unwrap();
        let back = TeamKeys::load(&store).unwrap();
        assert_eq!((back.key, back.secret, back.jwt, back.joined.unwrap().entry), (keys.key, keys.secret, keys.jwt, entry));
        assert!(store.get().unwrap().encode_utf16().count() <= 1280);
    }
}
