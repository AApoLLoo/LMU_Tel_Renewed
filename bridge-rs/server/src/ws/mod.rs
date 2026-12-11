//! WebSocket endpoints: `/ws/bridge` (drivers' bridges) and, later, `/ws/site`.

pub mod bridge;

/// Largest frame or message accepted from a client.
pub const WS_MAX: usize = 256 * 1024;
