# Une session par équipe — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A driver swap keeps the team's live session: the server recognises another bridge's announcement of the same game session and files its laps under the current session.

**Architecture:** The bridge adds the game session's elapsed time to `SessionStarted`; the server turns it into a game start time and, when applying an announcement, aliases a same-kind, same-track session starting within 120 s instead of switching.

**Tech Stack:** Rust (protocol crate, Tauri bridge, axum server), ts-rs bindings.

**Spec:** `docs/superpowers/specs/2026-12-12-team-session-across-drivers-design.md`

## Global Constraints

- Same session = same `kind`, same `track`, game starts within 120 000 ms.
- Restored session (unknown start): same kind and track suffice. Announcement without `elapsed_s`: new session.
- `elapsed_s` is `#[serde(default)]`.

## Review Focus

1. Same driver restarts the race on the same track (elapsed back near 0): new session, laps cleared. → test `restart_on_same_track_is_a_new_session`.
2. Swap back to the first driver: still one session, laps kept. → covered in `driver_swap_keeps_the_session`.
3. Lap from an aliased id is stored with the current session id (DB rows under one session). → asserted in `driver_swap_keeps_the_session`.

---

### Task 1: Protocol and bridge send the elapsed time

**Files:** `bridge-rs/crates/protocol/src/bridge.rs` (`SessionStarted`), `bridge-rs/crates/protocol/bindings/SessionStarted.ts` (regenerated: `cargo test -p protocol -- --ignored export_bindings`), `bridge-rs/app/src-tauri/src/race.rs:94`; struct literals in `protocol/src/tests.rs`, `app/src-tauri/tests/link.rs`, `server/tests/hub.rs`, `server/tests/ws_site.rs`, `server/src/hub/state.rs` tests.

**Interfaces:** Produces `SessionStarted { session_id, kind, track, driver_name, elapsed_s: Option<f64> }`.

- [ ] Test in `race.rs` `first_frame_starts_session`: with `b.set_info(|i| i.mCurrentET = 120.0)`, `s.elapsed_s == Some(120.0)`. Run → fails to compile.
- [ ] Add the field; bridge fills it with `finite(info.mCurrentET)` when ≥ 0; regenerate bindings; fix literals with `elapsed_s: None`.
- [ ] `cargo test -p protocol -p nmfs-bridge -p nmfs-server` → pass. Commit `Protocol: session start carries the game session's elapsed time`.

### Task 2: Server keeps one session across drivers

**Files:** `bridge-rs/server/src/hub/state.rs`, `bridge-rs/server/src/hub/team.rs:414`.

**Interfaces:** `RaceState::session_started(&mut self, user: &str, s: &SessionStarted, now_ms: u64) -> Vec<Change>`; `announced: BTreeMap<String, (SessionSummary, Option<u64>)>`; `aliases: BTreeSet<String>`; current session's game start `Option<u64>`.

- [ ] Tests: `driver_swap_keeps_the_session` (max S1 elapsed 100 s at 1 000 000 ms; lap 1; lea announces S2 elapsed 400 s at 1 300 000 ms; lea in car → no `Change::Session`; lea's lap 2 with id S2 → `Change::Lap` whose `session_id` is S1; max back → no `Change::Session`, 2 laps), `restart_on_same_track_is_a_new_session` (max S1 then S3 elapsed 5 s at 2 000 000 ms → `Change::Session(S3)`, laps cleared), `restored_session_continues_on_same_kind_and_track`. Run → fail.
- [ ] Implement per spec; `team.rs` passes `now_ms()`.
- [ ] `cargo test -p nmfs-server` → pass. Commit `Server: one session per team across driver swaps`.
