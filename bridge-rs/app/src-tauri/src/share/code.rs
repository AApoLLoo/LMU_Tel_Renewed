//! The code a driver sends to friends: who to call, where to meet, and the secret that opens.

use data_encoding::BASE64URL_NOPAD;
use iroh::{EndpointAddr, EndpointId, RelayUrl};

const PREFIX: &str = "NMFS-";

#[derive(Debug, Clone)]
pub struct Invite {
    pub addr: EndpointAddr,
    pub secret: [u8; 16],
}

/// Catches a code cut short when copied.
fn sum(bytes: &[u8]) -> [u8; 2] {
    bytes.iter().fold(0u16, |h, b| h.wrapping_mul(31).wrapping_add(u16::from(*b))).to_be_bytes()
}

impl Invite {
    /// The friend's address list stays out of it: the rendezvous is enough.
    pub fn encode(&self) -> String {
        let mut b = [&self.secret[..], self.addr.id.as_bytes()].concat();
        if let Some(relay) = self.addr.relay_urls().next() {
            b.extend(relay.to_string().bytes());
        }
        b.extend(sum(&b));
        format!("{PREFIX}{}", BASE64URL_NOPAD.encode(&b))
    }

    pub fn decode(code: &str) -> Result<Invite, String> {
        Self::parse(code.trim()).ok_or_else(|| "Code illisible : recopie-le en entier, de NMFS- jusqu'à la fin".into())
    }

    fn parse(code: &str) -> Option<Invite> {
        let bytes = BASE64URL_NOPAD.decode(code.strip_prefix(PREFIX)?.as_bytes()).ok()?;
        let (b, check) = bytes.split_last_chunk::<2>()?;
        let (secret, rest) = b.split_first_chunk::<16>()?;
        let (id, relay) = rest.split_first_chunk::<32>()?;
        if sum(b) != *check {
            return None;
        }
        let mut addr = EndpointAddr::new(EndpointId::from_bytes(id).ok()?);
        if !relay.is_empty() {
            addr = addr.with_relay_url(std::str::from_utf8(relay).ok()?.parse::<RelayUrl>().ok()?);
        }
        Some(Invite { addr, secret: *secret })
    }
}
