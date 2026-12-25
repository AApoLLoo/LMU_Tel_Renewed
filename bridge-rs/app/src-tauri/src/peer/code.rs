//! The code a driver sends to others: who to call, where to meet, and the secret that opens.

use data_encoding::BASE64URL_NOPAD;
use iroh::{EndpointAddr, EndpointId, RelayUrl};

/// What a code opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A team race.
    Team,
    /// The Paddock, where teams meet.
    Paddock,
}

impl Kind {
    fn prefix(self) -> &'static str {
        match self {
            Kind::Team => "EQUIPE-",
            Kind::Paddock => "PADDOCK-",
        }
    }

    /// For a code pasted in the wrong place.
    fn belongs(self) -> &'static str {
        match self {
            Kind::Team => "C'est un code d'équipe : va dans Réglages, « Course en équipe »",
            Kind::Paddock => "C'est un code de Paddock : ouvre ton tableau de bord et colle-le dans « Paddock »",
        }
    }
}

/// Sent by the versions that shared a session between friends.
const OLD: &str = "NMFS-";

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
    /// The PC's address list stays out of it: the rendezvous is enough.
    pub fn encode(&self, kind: Kind) -> String {
        let mut b = [&self.secret[..], self.addr.id.as_bytes()].concat();
        if let Some(relay) = self.addr.relay_urls().next() {
            b.extend(relay.to_string().bytes());
        }
        b.extend(sum(&b));
        format!("{}{}", kind.prefix(), BASE64URL_NOPAD.encode(&b))
    }

    pub fn decode(code: &str, kind: Kind) -> Result<Invite, String> {
        let code = code.trim();
        if code.starts_with(OLD) {
            return Err("Les codes de partage ne marchent plus : retrouvez-vous dans un Paddock, depuis ton tableau de bord".into());
        }
        if let Some(other) = [Kind::Team, Kind::Paddock].into_iter().find(|k| *k != kind && code.starts_with(k.prefix())) {
            return Err(other.belongs().into());
        }
        Self::parse(code, kind).ok_or_else(|| format!("Code illisible : recopie-le en entier, de {} jusqu'à la fin", kind.prefix()))
    }

    fn parse(code: &str, kind: Kind) -> Option<Invite> {
        let bytes = BASE64URL_NOPAD.decode(code.strip_prefix(kind.prefix())?.as_bytes()).ok()?;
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
