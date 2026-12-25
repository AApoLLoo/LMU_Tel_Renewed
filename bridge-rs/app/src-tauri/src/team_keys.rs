//! Who this PC is in the team races or in the Paddock, and how to go back. All of it is secret: it
//! stays in Windows Credential Manager.

use crate::auth_store::TokenStore;
use crate::team::new_secret;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct TeamKeys {
    /// This PC's key.
    #[serde(with = "text")]
    pub key: [u8; 32],
    /// In the code of the races this PC opens.
    #[serde(with = "text")]
    pub secret: [u8; 16],
    /// The race this PC is in, or the last one it left.
    pub joined: Option<Joined>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Joined {
    /// Its secret, and a PC that was in it: this one when it opened the race.
    pub code: String,
    /// Who hosted it. Empty when saved by an older version.
    #[serde(default)]
    pub host: String,
}

impl TeamKeys {
    /// Made the first time.
    pub fn load(store: &dyn TokenStore) -> Result<TeamKeys, String> {
        if let Some(keys) = store.get().and_then(|s| serde_json::from_str(&s).ok()) {
            return Ok(keys);
        }
        let keys = TeamKeys { key: new_secret()?, secret: new_secret()?, joined: None };
        keys.save(store)?;
        Ok(keys)
    }

    pub fn save(&self, store: &dyn TokenStore) -> Result<(), String> {
        store.set(&serde_json::to_string(self).expect("keys serialize")).map_err(|e| format!("Impossible de garder les clés de liaison sur ce PC : {e}"))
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

    /// Written before the takeover existed: the code still opens the race.
    #[test]
    fn older_keys_are_kept() {
        let store = MemoryStore::default();
        let b64 = |n: usize| data_encoding::BASE64.encode(&vec![3; n]);
        let old = format!(r#"{{"key":"{}","secret":"{}","jwt":"{}","joined":{{"code":"EQUIPE-x","entry":{{"host":"Max","pass":{{"token":"t","username":"u","team_id":"equipe"}}}}}}}}"#, b64(32), b64(16), b64(32));
        store.set(&old).unwrap();
        let keys = TeamKeys::load(&store).unwrap();
        assert_eq!((keys.key, keys.secret, keys.joined.unwrap().code.as_str()), ([3; 32], [3; 16], "EQUIPE-x"));
    }

    #[test]
    fn keys_are_kept_and_fit_in_windows() {
        let store = MemoryStore::default();
        let mut keys = TeamKeys::load(&store).unwrap();
        assert!(keys.joined.is_none());
        let host = "É".repeat(32);
        keys.joined = Some(Joined { code: "EQUIPE-".to_string() + &"x".repeat(140), host: host.clone() });
        keys.save(&store).unwrap();
        let back = TeamKeys::load(&store).unwrap();
        assert_eq!((back.key, back.secret, back.joined.unwrap().host), (keys.key, keys.secret, host));
        assert!(store.get().unwrap().encode_utf16().count() <= 1280);
    }
}
