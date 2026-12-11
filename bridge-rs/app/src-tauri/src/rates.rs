//! Every send cadence, in one place.

use std::time::{Duration, Instant};

pub const CAR: Duration = Duration::from_millis(50);
pub const FIELD: Duration = Duration::from_millis(500);
pub const ENV: Duration = Duration::from_secs(5);
pub const PRESENCE: Duration = Duration::from_secs(1);
pub const GAME_RETRY: Duration = Duration::from_secs(2);
pub const UI: Duration = Duration::from_millis(250);
/// Reconnection and upload retries: start here, double on each failure, cap at RETRY_MAX.
pub const RETRY_MIN: Duration = Duration::from_secs(1);
pub const RETRY_MAX: Duration = Duration::from_secs(30);

pub fn next_retry(current: Duration) -> Duration {
    (current * 2).min(RETRY_MAX)
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Due {
    pub car: bool,
    pub field: bool,
    pub env: bool,
    pub presence: bool,
}

#[derive(Default)]
pub struct Scheduler {
    last: [Option<Instant>; 4],
}

impl Scheduler {
    /// Which tiers are due at `now`; marks them as sent. The first call makes everything due.
    pub fn due(&mut self, now: Instant) -> Due {
        let mut tick = |i: usize, every: Duration| {
            let due = self.last[i].is_none_or(|t| now.saturating_duration_since(t) >= every);
            if due {
                self.last[i] = Some(now);
            }
            due
        };
        Due { car: tick(0, CAR), field: tick(1, FIELD), env: tick(2, ENV), presence: tick(3, PRESENCE) }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn scheduler_first_call_all_due() {
        let mut s = Scheduler::default();
        let d = s.due(Instant::now());
        assert!(d.car && d.field && d.env && d.presence);
    }

    #[test]
    fn scheduler_car_every_50ms_field_every_500ms() {
        let mut s = Scheduler::default();
        let t0 = Instant::now();
        s.due(t0);
        let (mut cars, mut fields) = (0, 0);
        for k in 1..=10 {
            let d = s.due(t0 + Duration::from_millis(50 * k));
            cars += d.car as u32;
            fields += d.field as u32;
        }
        assert_eq!(cars, 10);
        assert_eq!(fields, 1);
    }
}
