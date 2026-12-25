//! `session_id` is built by the bridge as `<team>_<KIND>_<unix seconds>`; team ids may contain `_`.

use protocol::SessionKind;

pub fn parse(id: &str) -> Option<(&str, SessionKind, u64)> {
    let mut parts = id.rsplitn(3, '_');
    let unix = parts.next()?.parse().ok()?;
    let kind = match parts.next()? {
        "TEST" => SessionKind::Test,
        "PRACTICE" => SessionKind::Practice,
        "QUALIFY" => SessionKind::Qualify,
        "WARMUP" => SessionKind::Warmup,
        "RACE" => SessionKind::Race,
        _ => return None,
    };
    let team = parts.next().filter(|t| !t.is_empty())?;
    Some((team, kind, unix))
}

/// How a session kind is stored in `sessions.kind`: its protocol name (`race`, `qualify`…).
pub fn kind_str(k: SessionKind) -> String {
    serde_json::to_value(k).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default()
}

pub fn parse_kind(s: &str) -> SessionKind {
    serde_json::from_value(serde_json::Value::String(s.into())).unwrap_or(SessionKind::Practice)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_bridge_ids() {
        assert_eq!(parse("nmfs-24h_RACE_1765400000"), Some(("nmfs-24h", SessionKind::Race, 1765400000)));
        assert_eq!(parse("nmfs_24h_QUALIFY_12"), Some(("nmfs_24h", SessionKind::Qualify, 12)));
        assert_eq!(parse("nounderscore"), None);
        assert_eq!(parse("nmfs_FOO_12"), None);
        assert_eq!(parse("_RACE_12"), None);
        assert_eq!(parse("nmfs_RACE_x"), None);
    }
}
