# Game data for the strategy — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Carry track limits, pit stop times, sectors, tyre and hybrid data from LMU to the site, and use them in the strategy (stop durations, tyres per stint, wear, track-limit alert, sector comparison).

**Architecture:**
- New optional fields in the `protocol` crate. The bridge fills them from shared memory and REST.
- The server stores lap sectors.
- The site gets pure functions in `site/src/engine` and shows them in the existing views.

**Tech Stack:** Rust (protocol with ts-rs, Tauri bridge, axum + sqlx server); React + Vite + Vitest + Tailwind site.

**Spec:** `docs/superpowers/specs/2026-12-12-game-data-for-strategy-design.md`

## Global Constraints

- Every new wire field is optional: `Option<…>`, or `#[serde(default)]` on arrays and bools. Older bridges and sites stay readable.
- Sectors on the wire are split times, not cumulative. A value ≤ 0 or non-finite is `None`.
- Stop duration = `max(concurrent operations) + sum(non-concurrent operations)`. Random delays are not counted.
- Plan tyres: `'4' | '2' | '0'`. Any other value, including `'AUTO'` and missing, counts as 4. The stint at index 0 never counts a change.
- Wear threshold for "laps left": 0.30 fraction remaining (a constant).
- Track limits: points = floor(steps / per_point); threshold = ceil(per_penalty / per_point). The alert shows from half the threshold and is urgent at threshold − 1.
- Unit hypotheses, converted in the bridge:
  - `mOptimalTemp`: °C if < 200, else Kelvin minus 273.15.
  - `mSoC`: fraction if ≤ 1, else divided by 100.
  - `virtualEnergyFillRate` × 100 = %/s.
- Checks before each commit:
  - Rust: `cargo test` for the touched crates, and `cargo clippy --all-targets` with no new warnings in touched files.
  - Site: `npm run lint && npm run typecheck && npm test`.
- Bindings:
  - Regenerate with `cargo test -p protocol -- --ignored export_bindings`.
  - UI bindings, if touched: `cargo test -p nmfs-bridge --test commands -- --ignored export_bindings`.
- Never stage `.gitignore` (deleted locally by the user) nor `lmu-server/`.

## Review Focus

1. An old plan whose stints say `tyres: 'AUTO'` or nothing counts as a 4-tyre change, never as 0. Test in Task 4.
2. With no game pit times (bridge offline, or an old bridge), the stop duration falls back to the game estimate, then to the manual setting, as today. Test in Task 4.
3. A stop that adds no fuel and no energy (short last stint) lasts only its tyre and driver operations. Test in Task 4.
4. Laps recorded before this version have no sectors. The sector table shows "pas encore de secteurs" and does not crash. Test in Task 5.
5. Track-limit settings of 0 (session without limits) show nothing and divide by nothing. Tests in Task 2 and Task 5.

---

### Task 1: Protocol fields

**Files:**
- Modify: `bridge-rs/crates/protocol/src/bridge.rs` (Car, Tyres, Hybrid, SessionInfo, FieldVehicle, Env, LapCompleted; new `PitStopTimes`)
- Modify: `bridge-rs/crates/protocol/src/site.rs` (LapRecord)
- Modify: `bridge-rs/crates/protocol/bindings/*` (regenerated)
- Modify: every struct literal that stops compiling (bridge, server, tests), and `site/src/live/demo.ts` plus site tests that build these objects
- Test: `bridge-rs/crates/protocol` existing round-trip tests

**Interfaces:**
- Produces:
  - `Car.track_limits_steps: Option<u8>`
  - `SessionInfo.track_limits_steps_per_point: Option<u8>` and `SessionInfo.track_limits_steps_per_penalty: Option<u8>`
  - `Tyres.optimal_c: Wheels<Option<f64>>`
  - `Hybrid.regen_kw: Option<f64>`, `Hybrid.soc: Option<f64>`, `Hybrid.lift_and_coast: Option<u8>`
  - `FieldVehicle.last_sectors_s: [Option<f64>; 3]`
  - `LapCompleted.sectors_s: [Option<f64>; 3]` and `LapRecord.sectors_s: [Option<f64>; 3]`
  - `Env.pit_stop_times: Option<PitStopTimes>` and `Env.tyres_available: Option<i64>`
  - `pub struct PitStopTimes`, all fields `Option<f64>` except the four `*_concurrent: bool`:
    - fuel: `fuel_fill_lps`, `fuel_insert_s`, `fuel_remove_s`, `fuel_concurrent`
    - energy: `ve_fill_pct_s`, `ve_insert_s`, `ve_remove_s`, `ve_concurrent`
    - tyres: `four_tyres_s`, `two_tyres_s`, `tyres_concurrent`
    - driver: `driver_change_s`, `driver_concurrent`
  - Every new field carries `#[serde(default)]`.

- [ ] **Step 1: Write the failing test**

  `old_lap_completed_without_sectors_still_parses` in the protocol tests: deserializing `{"t":"lap_completed", …}`, without `sectors_s`, gives `sectors_s == [None, None, None]`. Use the existing tag format of `BridgeMessage`.

- [ ] **Step 2: Run it.** `cargo test -p protocol old_lap_completed` → FAIL: no field `sectors_s`.
- [ ] **Step 3: Add the fields and `PitStopTimes`.**

  `PitStopTimes` derives the same traits as `Env`. Fill new fields with defaults (`None`, `[None; 3]`, `false`) in every literal that breaks. `site/src/live/demo.ts` fills realistic values:
  - Pit stop times seen in game: 3.4 L/s, insert 1, remove 1, fuel concurrent; VE 2.5 %/s, concurrent; 4 tyres 12 s, 2 tyres 4.5 s, not concurrent; driver 25 s, concurrent.
  - `tyres_available: 56`.
  - Sectors summing to the lap time.

- [ ] **Step 4: Regenerate bindings and run.**

  `cargo test -p protocol -- --ignored export_bindings`, then `cargo test -p protocol -p nmfs-bridge -p nmfs-server` → PASS. In `site`: `npm run typecheck && npm test` → PASS.

- [ ] **Step 5: Commit** — "Protocol: track limits, pit stop times, sectors, optimal tyre temperature, hybrid regen, state of charge and lift-and-coast".

### Task 2: Bridge fills the fields

**Files:**
- Modify: `bridge-rs/app/src-tauri/src/convert.rs` (`car`, `field`, `env`)
- Modify: `bridge-rs/crates/lmu-reader/src/rest.rs` (`RestData`, `apply`)
- Modify: `bridge-rs/app/src-tauri/src/race.rs` (`scored`)
- Test: tests in `convert.rs`, `rest.rs` and `race.rs`

**Interfaces:**
- Consumes: Task 1 fields.
- Produces:
  - `pub fn sectors(s1: f64, s2_cum: f64, lap: f64) -> [Option<f64>; 3]` in `convert.rs`. It returns `[s1, s2_cum − s1, lap − s2_cum]`, each `None` unless finite and > 0.
  - `RestData.pit_stop_times: Option<protocol-free struct>`. Mirror the fields in `lmu_reader::rest::PitStopTimes`, since lmu-reader does not depend on protocol. `env()` maps it.
  - `RestData.tyres_available: Option<i64>`.

- [ ] **Step 1: Write the failing tests**
  - `sectors_are_split_times`:
    - `sectors(30.0, 65.0, 100.0) == [Some(30.0), Some(35.0), Some(35.0)]`
    - `sectors(-1.0, 65.0, 100.0)[0] == None`
    - `sectors(30.0, 65.0, -1.0)[2] == None`
  - `car_reads_track_limits_hybrid_and_optimal_temp`, with SnapBuilder telemetry:
    - `mTrackLimitsSteps = 6` → `Some(6)`
    - `mRegen = 120.0` → `regen_kw == Some(120.0)`
    - `mSoC = 0.55` → `Some(0.55)`; `mSoC = 55.0` → `Some(0.55)`
    - `mLiftAndCoastProgress = 40` → `Some(40)`
    - wheel `mOptimalTemp = 85.0` → `Some(85.0)`; `= 358.15` → `Some(85.0)`; `= 0.0` → `None`
  - `field_reads_last_sectors_and_track_limit_settings`:
    - vehicle `mLastSector1 = 30`, `mLastSector2 = 65`, `mLastLapTime = 100` → `[Some(30), Some(35), Some(35)]`
    - info `mTrackLimitsStepsPerPoint = 2`, `…PerPenalty = 8` → `Some(2)`, `Some(8)`; both 0 → `None`
  - `rest_reads_pit_stop_times_and_tyres_available`. Apply the RepairAndRefuel JSON with `"pitStopTimes":{"times":{"FuelFillRate":3.4,"FuelInsert":1,"FuelRemove":1,"FuelTimeConcurrent":1,"virtualEnergyFillRate":0.025,"virtualEnergyInsert":0,"virtualEnergyRemove":0,"virtualEnergyTimeConcurrent":1,"FourTireChange":12,"TwoTireChange":4.5,"TireTimeConcurrent":0,"DriverChange":25,"DriverConcurrent":1}}`. Expect:
    - `fuel_fill_lps == Some(3.4)`
    - `ve_fill_pct_s == Some(2.5)`
    - `tyres_concurrent == false`
    - `driver_concurrent == true`
    - Sessions JSON `{"SESSSET_tires_available_in_garage":{"currentValue":56}}` → `tyres_available == Some(56)`
    - A missing key → that field `None`
  - `counted_lap_carries_its_sectors` in `race.rs`: scoring counts the lap with `mLastLapTime = 100`, `mLastSector1 = 30`, `mLastSector2 = 65` → `sectors_s == [Some(30), Some(35), Some(35)]`. A lap counted with time −1 gets `[None; 3]`.
- [ ] **Step 2: Run.** `cargo test -p nmfs-bridge -p lmu-reader` → the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Optimal temperature and state of charge use the Global Constraints rules.
  - `scored()` fills `sectors_s` only when `lap_time` is `Some`.
  - REST: the concurrent flags are `!= 0`.
- [ ] **Step 4: Run.** Same command, then clippy → PASS, no new warnings.
- [ ] **Step 5: Commit** — "Bridge: reads track limits, pit stop times, sectors, tyres available, optimal tyre temperature and hybrid data".

### Task 3: Server stores lap sectors

**Files:**
- Create: `bridge-rs/server/migrations/0003_lap_sectors.sql`, with `ALTER TABLE laps ADD COLUMN sector1 double precision, ADD COLUMN sector2 double precision, ADD COLUMN sector3 double precision;`
- Modify: `bridge-rs/server/src/hub/state.rs` (`lap_completed` copies `sectors_s`)
- Modify: `bridge-rs/server/src/hub/team.rs` (insert binds 3 columns; load reads them)
- Test: `bridge-rs/server/src/hub/state.rs` tests; `bridge-rs/server/tests/hub.rs`

**Interfaces:**
- Consumes: `LapCompleted.sectors_s`, `LapRecord.sectors_s`.

- [ ] **Step 1: Write the failing tests**
  - `lap_record_keeps_sectors` in `state.rs`: a lap with `sectors_s: [Some(30.0), Some(35.0), Some(35.0)]` → the `Change::Lap` record has the same `sectors_s`.
  - `lap_sectors_survive_a_restart` in `tests/hub.rs`: persist a lap with sectors, restore the team, and the loaded lap has the same `sectors_s`. Follow the pattern of the existing restart test.
- [ ] **Step 2: Run.** `cargo test -p nmfs-server` → the 2 tests FAIL.
- [ ] **Step 3: Implement** the migration, state copy, insert and load.
- [ ] **Step 4: Run.** `cargo test -p nmfs-server` → all PASS.
- [ ] **Step 5: Commit** — "Server: stores lap sectors".

### Task 4: Site — stop durations and tyres per stint (A, B)

**Files:**
- Create: `site/src/engine/pitStop.ts` with `stopSeconds`, `tyreChange` and `tyresUsed`
- Modify: `site/src/engine/strategyEngine.ts` (`Stint.stopS`, `StrategyInput.pitStopTimes`, `pitLossSeconds` use)
- Modify: `site/src/engine/inputs.ts` (passes `env.pit_stop_times`)
- Test: `site/src/engine/pitStop.test.ts`, `site/src/engine/strategyEngine.test.ts`

**Interfaces:**
- Consumes: `Env.pit_stop_times`, `Env.tyres_available`.
- Produces:
  - `stopSeconds(t: PitStopTimes, s: { fuelL: number; vePct: number; tyres: 0 | 2 | 4; driverChange: boolean }): number`
  - `tyreChange(t: string | undefined): 0 | 2 | 4`
  - `tyresUsed(stints: { id: number; tyres?: string }[]): number`, the sum of `tyreChange` over stints with `id ≥ 1`
  - `Stint.stopS?: number`: the stationary time of the stop **before** this stint. Absent for the current stint and for done stints.
  - `StrategyInput.pitStopTimes?: PitStopTimes | null`

- [ ] **Step 1: Write the failing tests** (`pitStop.test.ts`), with `T` = the game times of Task 1.
  - `fuel_and_energy_run_together`: `stopSeconds(T, {fuelL: 10.8, vePct: 10.3, tyres: 0, driverChange: false})` ≈ `max(1 + 10.8/3.4 + 1, 10.3/2.5)` = 5.18 (toBeCloseTo, 2).
  - `tyres_add_after_concurrent_work`: `{fuelL: 34, vePct: 0, tyres: 4, driverChange: false}` → `max(1 + 10 + 1) + 12` = 24.
  - `driver_change_is_concurrent`: `{fuelL: 0, vePct: 0, tyres: 0, driverChange: true}` → 25.
  - `no_fuel_no_energy_only_tyres` (Review Focus 3): `{fuelL: 0, vePct: 0, tyres: 2, driverChange: false}` → 4.5.
  - `missing_rate_skips_the_operation`: `fuel_fill_lps: null` with fuel 10 → that operation counts 0.
  - `tyre_change_values` (Review Focus 1):
    - `tyreChange('4') === 4`, `tyreChange('2') === 2`, `tyreChange('0') === 0`
    - `tyreChange('AUTO') === 4`, `tyreChange(undefined) === 4`
    - `tyresUsed([{id:0},{id:1},{id:2,tyres:'2'}]) === 6`

  In `strategyEngine.test.ts`:
  - `future_stints_carry_their_stop_duration`: with `pitStopTimes: T` and two drivers alternating, the next stint has `stopS` = `stopSeconds` of its fuel, VE, tyres 4 and driverChange true. The current stint has no `stopS`.
  - `stop_duration_falls_back_without_game_times` (Review Focus 2): `pitStopTimes: null` → every `stopS` is undefined, and `pitPrediction` uses `pitLossSeconds(strategyEstPitTime)` as today.
- [ ] **Step 2: Run.** `npx vitest run src/engine` → FAIL.
- [ ] **Step 3: Implement.**
  - Each operation lasts:
    - fuel: insert + remove + L / rate, when L > 0 and rate > 0;
    - energy: same, with % and %/s;
    - tyres: `four_tyres_s` or `two_tyres_s`;
    - driver: `driver_change_s` when changed.
    - Otherwise 0.
  - Combine with `max(concurrent) + sum(others)`.
  - In the engine, a future stint's stop is:
    - `vePct` = min(100, lapsCount × veCons) when VE is used, else 0;
    - `fuelL` = vePct × fuelEnergyRatio when VE is used, else min(tank, lapsCount × fuelCons);
    - tyres = `tyreChange(config.tyres)`;
    - driverChange = the driver differs from the previous stint.
  - Pit prediction and fuel saving use `pitLossSeconds(nextStint.stopS ?? strategyEstPitTime)`.
- [ ] **Step 4: Run.** `npm run lint && npm run typecheck && npm test` → PASS.
- [ ] **Step 5: Commit** — "Site: stop duration from the game's pit times; tyres per stint".

### Task 5: Site — wear, track limits, sectors (C, D, E)

**Files:**
- Create: `site/src/engine/tyreWear.ts`, `site/src/engine/trackLimits.ts`, `site/src/engine/sectors.ts`
- Modify: `site/src/live/store.ts` (wear history)
- Test: the matching `*.test.ts`, and `site/src/live/store.test.ts` (or the existing store test file)

**Interfaces:**
- Produces:
  - Store: `LiveState.wearHistory: { lap: number; wear: (number | null)[] }[]`. Append when `car.lap` changes; keep the last 200; clear on a new session.
  - `tyreWear(history): { perLap: (number | null)[]; lapsLeft: number | null } | null`.
    - It works on the current set: the entries after the last one where any wheel's wear rose by more than 0.05 (a tyre change).
    - `perLap[i]` = (first − last) / (laps between), and needs at least 2 entries.
    - `lapsLeft` = floor of min over wheels of (last − 0.30) / perLap; `null` when no rate is > 0.
  - `trackLimits(steps, perPoint, perPenalty): { points: number; threshold: number; level: 'none' | 'warn' | 'urgent' } | null`.
    - `null` when any value is null, or when `perPoint` or `perPenalty` is 0.
    - `warn` when points ≥ threshold / 2; `urgent` when points ≥ threshold − 1.
  - `driverSectors(laps: LapRecord[]): { driver: string; best: (number | null)[]; theoretical: number | null }[]`.
    - It uses valid laps only (not invalidated, not pit), with sectors.
    - `theoretical` is the sum when all 3 bests are known.
    - A driver without any sector gets `best = [null, null, null]`.

- [ ] **Step 1: Write the failing tests**
  - `wear_rate_over_the_current_set`. History, as fractions:
    - lap 10: [0.9, 0.9, 0.9, 0.9]
    - lap 11: [1, 1, 1, 1] (new set)
    - lap 12: [0.98, 0.97, 0.98, 0.98]
    - lap 14: [0.94, 0.91, 0.94, 0.94]

    Expect `perLap ≈ [0.02, 0.03, 0.02, 0.02]` and `lapsLeft = floor((0.91 − 0.30) / 0.03)` = 20.
  - `wear_needs_two_laps`: one entry → `null`.
  - `track_limits_levels` (Review Focus 5):
    - `trackLimits(2, 2, 8)` → points 1, threshold 4, `'none'`
    - `trackLimits(4, 2, 8)` → `'warn'`
    - `trackLimits(6, 2, 8)` → `'urgent'`
    - `trackLimits(6, 0, 8) === null`
    - `trackLimits(null, 2, 8) === null`
  - `driver_sectors_best_and_theoretical`:
    - Two drivers with valid laps with sectors, one invalidated lap with faster sectors (ignored), one pit lap (ignored).
    - Expect the per-driver bests and the sum.
  - `laps_without_sectors_give_empty_bests` (Review Focus 4): laps with `sectors_s: [null, null, null]` → `best: [null, null, null]`, `theoretical: null`.
  - `store_records_wear_each_lap`: applying two car events with `lap` 3 and then 4 appends two entries.
- [ ] **Step 2: Run.** `npx vitest run src/engine src/live` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** `npm run lint && npm run typecheck && npm test` → PASS.
- [ ] **Step 5: Commit** — "Site: tyre wear per lap, track-limit levels and sector bests per driver".

### Task 6: Site — screens

**Files:**
- Modify: `site/src/views/strategy/StintTable.tsx`
  - A "Pneus" column with a 4/2/0 selector, saved with `setStint(p, id, { tyres })`.
  - A "Arrêt" column showing `stopS` in seconds.
- Modify: `site/src/views/StrategyView.tsx`
  - "Prochain arrêt" shows `next.stopS` (labelled "calculé") beside the game estimate.
  - Tyre counter, when `env.tyres_available` is known: "Pneus : X / N", red when over. X = `tyresUsed` over the plan's stints, past and planned.
  - Track-limits alert card.
  - "Secteurs par pilote" card.
  - Wear card.
- Modify: `site/src/views/strategy/AlertCards.tsx`: `TrackLimitsCard`, `TyreWearCard`, `SectorsCard`.
- Modify: `site/src/dashboard/DriverColumn.tsx` and `site/src/views/RaceControlView.tsx`: a track-limits `Stat` showing "points / seuil".
- Modify: `site/src/views/LiveView.tsx`: S1, S2 and S3 columns. In each column, the best of each class is highlighted.
- Modify: `site/src/views/TelemetryView.tsx`
  - Regen kW, SoC % and lift-and-coast % beside the battery.
  - Tyre temperature colour against `optimal_c` when known: within ±10 °C green, otherwise the current thresholds.
- Test: `site/src/views/strategy/strategy.test.tsx`, `site/src/views/live/live.test.tsx`, `site/src/views/telemetry/telemetry.test.tsx`, `site/src/dashboard/dashboard.test.tsx`

- [ ] **Step 1: Write the failing tests**
  - `stint_tyres_selector_writes_the_plan`: choosing "2" on stint 1 writes `stints['1'].tyres === '2'`. Follow the pattern of the existing `settings_write_shared_plan`.
  - `tyre_counter_turns_red_over_the_allocation`: `tyres_available: 4` and two planned 4-tyre stops → the counter shows "8 / 4" with the alert style.
  - `track_limits_card_shows_points`: car steps 6, session per point 2 and per penalty 8 → the card shows "3 / 4".
  - `live_timing_shows_sectors`: a vehicle with `last_sectors_s [30, 35, 35]` → the cells "30.000", "35.000" and "35.000" appear, using the existing lap-time formatter.
  - `telemetry_shows_regen_and_soc`: `regen_kw 120`, `soc 0.55` → "120 kW" and "55 %".
- [ ] **Step 2: Run.** `npm test` → FAIL.
- [ ] **Step 3: Implement** in the existing style: `Card`, `Stat`, the current colours, French labels.
- [ ] **Step 4: Run.** `npm run lint && npm run typecheck && npm test && npm run build` → PASS.
- [ ] **Step 5: Commit** — "Site: tyres and stop time per stint, tyre count, track limits, sectors, wear, hybrid and optimal tyre temperature on screen".

### Task 7: Local run

- [ ] Restart the local server (migration 0003 applies on start) and let `tauri dev` rebuild the bridge.
  - Expected: the server log shows "listening" and the bridge reconnects.
- [ ] Force Vite to reload the changed site files: touch them, then check one served module contains the new code.
  - This is a reminder from the stale-cache incident.
