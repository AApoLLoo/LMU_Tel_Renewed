//! Settings from environment variables. Secrets never come from anywhere else.

use ipnet::IpNet;
use std::net::SocketAddr;
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyMode {
    /// Client IP = TCP peer; forwarding headers ignored.
    Direct,
    /// Behind `cloudflared` on the same host: `CF-Connecting-IP` is trusted.
    CloudflareTunnel,
    /// Public port behind Cloudflare's proxy: `CF-Connecting-IP` trusted only from Cloudflare ranges.
    CloudflareProxy,
}

#[derive(Debug, thiserror::Error)]
#[error("Configuration invalide : {0}")]
pub struct ConfigError(pub String);

pub struct Config {
    /// The SQLite file; created if missing.
    pub db_path: PathBuf,
    pub jwt_secret: Vec<u8>,
    pub site_origin: String,
    /// The built site, served beside the API; `None` when the site is hosted elsewhere.
    pub site_dir: Option<PathBuf>,
    pub listen_addr: SocketAddr,
    pub proxy_mode: ProxyMode,
    pub cloudflare_ranges: Vec<IpNet>,
    /// 0 = keep lap samples forever.
    pub retention_days: u32,
    /// Time a WebSocket client has to send its `hello`.
    pub hello_timeout: std::time::Duration,
}

impl std::fmt::Debug for Config {
    // Never prints the JWT secret.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("db_path", &self.db_path)
            .field("site_origin", &self.site_origin)
            .field("listen_addr", &self.listen_addr)
            .field("proxy_mode", &self.proxy_mode)
            .field("retention_days", &self.retention_days)
            .finish_non_exhaustive()
    }
}

impl Config {
    pub fn from_env() -> Result<Config, ConfigError> {
        Self::from_vars(|k| std::env::var(k).ok())
    }

    pub fn from_vars(get: impl Fn(&str) -> Option<String>) -> Result<Config, ConfigError> {
        let get = |k: &str| get(k).map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        let required = |k: &str| get(k).ok_or_else(|| ConfigError(format!("la variable {k} est obligatoire")));
        let jwt_secret = required("JWT_SECRET")?.into_bytes();
        if jwt_secret.len() < 32 {
            return Err(ConfigError("JWT_SECRET doit faire au moins 32 caractères".into()));
        }
        let listen_addr = get("LISTEN_ADDR").unwrap_or_else(|| "127.0.0.1:8080".into());
        let listen_addr = listen_addr.parse().map_err(|_| ConfigError(format!("LISTEN_ADDR invalide : {listen_addr}")))?;
        let proxy_mode = match get("PROXY_MODE").as_deref() {
            None | Some("direct") => ProxyMode::Direct,
            Some("cloudflare-tunnel") => ProxyMode::CloudflareTunnel,
            Some("cloudflare-proxy") => ProxyMode::CloudflareProxy,
            Some(v) => return Err(ConfigError(format!("PROXY_MODE inconnu : {v} (direct, cloudflare-tunnel ou cloudflare-proxy)"))),
        };
        let cloudflare_ranges = match get("CLOUDFLARE_IP_RANGES") {
            None => crate::cloudflare::ranges(),
            Some(list) => list
                .split(',')
                .map(|s| s.trim().parse().map_err(|_| ConfigError(format!("CLOUDFLARE_IP_RANGES : plage invalide {s:?}"))))
                .collect::<Result<_, _>>()?,
        };
        let retention_days = match get("LAP_SAMPLES_RETENTION_DAYS") {
            None => 30,
            Some(v) => v.parse().map_err(|_| ConfigError(format!("LAP_SAMPLES_RETENTION_DAYS doit être un nombre de jours ≥ 0 : {v}")))?,
        };
        let hello_timeout = match get("HELLO_TIMEOUT_MS") {
            None => 10_000,
            Some(v) => v.parse().map_err(|_| ConfigError(format!("HELLO_TIMEOUT_MS doit être un nombre de millisecondes : {v}")))?,
        };
        let hello_timeout = std::time::Duration::from_millis(hello_timeout);
        Ok(Config {
            db_path: required("NMFS_DB")?.into(),
            jwt_secret,
            site_origin: required("SITE_ORIGIN")?.trim_end_matches('/').to_string(),
            site_dir: get("NMFS_SITE_DIR").map(PathBuf::from),
            listen_addr,
            proxy_mode,
            cloudflare_ranges,
            retention_days,
            hello_timeout,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn vars(extra: &[(&str, &str)]) -> HashMap<String, String> {
        let mut m: HashMap<String, String> = [("NMFS_DB", "/var/lib/nmfs/nmfs.db"), ("JWT_SECRET", "0123456789abcdef0123456789abcdef"), ("SITE_ORIGIN", "https://site.fr")]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        for (k, v) in extra {
            if v.is_empty() {
                m.remove(*k);
            } else {
                m.insert(k.to_string(), v.to_string());
            }
        }
        m
    }

    fn load(extra: &[(&str, &str)]) -> Result<Config, ConfigError> {
        let m = vars(extra);
        Config::from_vars(|k| m.get(k).cloned())
    }

    #[test]
    fn missing_database_is_error() {
        let e = load(&[("NMFS_DB", "")]).unwrap_err();
        assert!(e.to_string().contains("NMFS_DB"), "{e}");
    }

    #[test]
    fn short_jwt_secret_is_error() {
        let e = load(&[("JWT_SECRET", "court")]).unwrap_err();
        assert!(e.to_string().contains("JWT_SECRET"), "{e}");
    }

    #[test]
    fn defaults() {
        let c = load(&[]).unwrap();
        assert_eq!(c.listen_addr, "127.0.0.1:8080".parse().unwrap());
        assert_eq!(c.proxy_mode, ProxyMode::Direct);
        assert_eq!(c.retention_days, 30);
        assert!(!c.cloudflare_ranges.is_empty());
        assert_eq!(c.site_origin, "https://site.fr");
    }

    #[test]
    fn proxy_mode_values() {
        assert_eq!(load(&[("PROXY_MODE", "cloudflare-tunnel")]).unwrap().proxy_mode, ProxyMode::CloudflareTunnel);
        assert_eq!(load(&[("PROXY_MODE", "cloudflare-proxy")]).unwrap().proxy_mode, ProxyMode::CloudflareProxy);
        assert!(load(&[("PROXY_MODE", "nginx")]).unwrap_err().to_string().contains("PROXY_MODE"));
    }

    #[test]
    fn cloudflare_ranges_override() {
        let c = load(&[("CLOUDFLARE_IP_RANGES", "10.0.0.0/8, 2001:db8::/32")]).unwrap();
        assert_eq!(c.cloudflare_ranges, vec!["10.0.0.0/8".parse().unwrap(), "2001:db8::/32".parse().unwrap()]);
        assert!(load(&[("CLOUDFLARE_IP_RANGES", "pas une plage")]).is_err());
    }

    #[test]
    fn retention_parsed() {
        assert_eq!(load(&[("LAP_SAMPLES_RETENTION_DAYS", "0")]).unwrap().retention_days, 0);
        assert!(load(&[("LAP_SAMPLES_RETENTION_DAYS", "-3")]).is_err());
    }
}
