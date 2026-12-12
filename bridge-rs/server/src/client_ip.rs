//! Client IP for the login limit, according to how the server is exposed (`PROXY_MODE`).

use crate::config::ProxyMode;
use axum::http::HeaderMap;
use ipnet::IpNet;
use std::collections::{HashMap, VecDeque};
pub use std::net::IpAddr;
use std::net::SocketAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

fn cf_header(headers: &HeaderMap) -> Option<IpAddr> {
    headers.get("cf-connecting-ip")?.to_str().ok()?.trim().parse().ok()
}

pub fn client_ip(mode: ProxyMode, cloudflare: &[IpNet], peer: SocketAddr, headers: &HeaderMap) -> IpAddr {
    let peer_ip = peer.ip().to_canonical();
    let trusted = match mode {
        ProxyMode::Direct => false,
        ProxyMode::CloudflareTunnel => true,
        ProxyMode::CloudflareProxy => cloudflare.iter().any(|r| r.contains(&peer_ip)),
    };
    if trusted { cf_header(headers).unwrap_or(peer_ip) } else { peer_ip }
}

const WINDOW: Duration = Duration::from_secs(60);
const MAX_PER_WINDOW: usize = 10;

/// 10 login attempts per sliding minute and per IP.
#[derive(Default)]
pub struct LoginLimiter(Mutex<HashMap<IpAddr, VecDeque<Instant>>>);

impl LoginLimiter {
    /// Records an attempt; `false` when the IP is over the limit.
    pub fn check(&self, ip: IpAddr, now: Instant) -> bool {
        let mut map = self.0.lock().unwrap();
        if map.len() > 10_000 {
            map.retain(|_, q| q.back().is_some_and(|t| now.saturating_duration_since(*t) < WINDOW));
        }
        let q = map.entry(ip).or_default();
        while q.front().is_some_and(|t| now.saturating_duration_since(*t) >= WINDOW) {
            q.pop_front();
        }
        if q.len() >= MAX_PER_WINDOW {
            return false;
        }
        q.push_back(now);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::ProxyMode;
    use axum::http::HeaderMap;

    fn headers(cf: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("cf-connecting-ip", cf.parse().unwrap());
        h
    }

    #[test]
    fn direct_ignores_headers() {
        let ip = client_ip(ProxyMode::Direct, &crate::cloudflare::ranges(), "173.245.48.1:5000".parse().unwrap(), &headers("1.2.3.4"));
        assert_eq!(ip, "173.245.48.1".parse::<IpAddr>().unwrap());
    }

    #[test]
    fn tunnel_uses_cf_header() {
        let ip = client_ip(ProxyMode::CloudflareTunnel, &[], "127.0.0.1:5000".parse().unwrap(), &headers("1.2.3.4"));
        assert_eq!(ip, "1.2.3.4".parse::<IpAddr>().unwrap());
        let no_header = client_ip(ProxyMode::CloudflareTunnel, &[], "127.0.0.1:5000".parse().unwrap(), &HeaderMap::new());
        assert_eq!(no_header, "127.0.0.1".parse::<IpAddr>().unwrap());
    }

    #[test]
    fn proxy_trusts_header_only_from_cloudflare_range() {
        let r = crate::cloudflare::ranges();
        let from_cf = client_ip(ProxyMode::CloudflareProxy, &r, "173.245.48.1:443".parse().unwrap(), &headers("1.2.3.4"));
        assert_eq!(from_cf, "1.2.3.4".parse::<IpAddr>().unwrap());
        let spoofed = client_ip(ProxyMode::CloudflareProxy, &r, "8.8.8.8:443".parse().unwrap(), &headers("1.2.3.4"));
        assert_eq!(spoofed, "8.8.8.8".parse::<IpAddr>().unwrap());
        let garbage = client_ip(ProxyMode::CloudflareProxy, &r, "173.245.48.1:443".parse().unwrap(), &headers("nope"));
        assert_eq!(garbage, "173.245.48.1".parse::<IpAddr>().unwrap());
    }

    #[test]
    fn limiter_allows_10_per_minute() {
        let l = LoginLimiter::default();
        let ip: IpAddr = "1.2.3.4".parse().unwrap();
        let t0 = std::time::Instant::now();
        for _ in 0..10 {
            assert!(l.check(ip, t0));
        }
        assert!(!l.check(ip, t0));
        assert!(l.check("5.6.7.8".parse().unwrap(), t0), "other IPs unaffected");
        assert!(l.check(ip, t0 + std::time::Duration::from_secs(61)), "window slides");
    }
}
