# Équipe sans voiture, réglages de course lus dans le jeu — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Teams no longer carry a car category (the class comes from the game), and the site's race settings use the game's values whenever the game sends them, the shared plan's manual values otherwise.

**Architecture:** Server drops `teams.car_category` and stops reading or returning it; the bridge's `Lineup` and team picker follow. On the site, one pure function `raceSettings(state, plan)` merges game values over the plan's manual values; every consumer of `plan.race.*` reads through it, and the settings window locks the fields the game supplies. Nothing new is written to the plan.

**Tech Stack:** Rust (axum, sqlx, PostgreSQL), Tauri + React bridge UI, React + Vite + Vitest site.

**Spec:** `docs/superpowers/specs/2026-12-12-team-without-car-race-settings-from-game-design.md`

## Global Constraints

- Approach A: the site picks at display time; the game's values are never written into the shared plan.
- Game value wins over manual; measured averages still win over both in calculations, as today.
- Drive time min/max and driver colours stay manual.
- No bridge is distributed: `carCategory` leaves `/api/my-lineups` with no compatibility shim.
- UI copy in French; the game tag reads « jeu ».
- `env.expected_ve_per_lap` is already % per lap (`"100% / 12.5 laps"` → 8), same unit as `plan.race.ve_per_lap`; `env.expected_fuel_per_lap` is L per lap.

## Review Focus

1. Game sends 0 before the car is loaded (`fuel_capacity_l: 0`, `end_s: 0`, estimate `0`): expect the manual value, not 0. → Task 4 test `zero_or_missing_game_values_fall_back_to_manual`.
2. Spectating or player missing from `field`: class is unknown; VE is assumed only if manual `ve_per_lap > 0` or a measured VE average exists. → Task 3 test `class_comes_from_player_vehicle`.
3. Game value arrives while a manual field has focus in the settings window: the field becomes locked and shows the game value; the manual value in the plan is unchanged. → Task 4 test `game_field_is_locked_and_tagged`.
4. A team list from the server without `carCategory` (all teams after this change): bridge team picker still renders. → Task 2 test.
5. Old site build still posting `car_category` to `POST /api/teams`: accepted and ignored. → Task 1 test `create_team_ignores_car_category`.

---

### Task 0: Commit the fixes from the first in-game test

**Files:** already modified: `bridge-rs/server/src/hub/state.rs`, `bridge-rs/app/src-tauri/src/link.rs`, `bridge-rs/app/src-tauri/tests/link.rs`

- [ ] **Step 1:** `cd bridge-rs && cargo test -p nmfs-server -p nmfs-bridge` → all pass.
- [ ] **Step 2: Commit** (only these three files; never `lmu-server/`, never the `.gitignore` deletion)

```bash
git add bridge-rs/server/src/hub/state.rs bridge-rs/app/src-tauri/src/link.rs bridge-rs/app/src-tauri/tests/link.rs
git commit -m "Server keeps a session announced before the driver is active; bridge resends it on every connection"
```

### Task 1: Server — team without category

**Files:**
- Create: `bridge-rs/server/migrations/0002_drop_team_car_category.sql`
- Modify: `bridge-rs/server/src/http/teams.rs` (`NewTeam`, `create`, `lineups`, `my_lineups`, `list`)
- Test: `bridge-rs/server/tests/teams.rs`, `bridge-rs/server/tests/common/mod.rs` (`create_team` stops sending `car_category`)

**Interfaces:**
- Produces: `GET /api/my-lineups` and `GET /api/teams` items are exactly `{"id": string, "myRole": string | null}`.

- [ ] **Step 1: Update tests.** In `create_team_makes_leader_and_strategy` expect `json!([{"id": "nmfs-24h", "myRole": "leader"}])`. In `recreate_existing_team_is_409_and_keeps_owner` drop the `car_category` SQL check. Add:

```rust
#[tokio::test(flavor = "multi_thread")]
async fn create_team_ignores_car_category() {
    let app = TestApp::spawn().await;
    let max = register(&app, "max").await;
    let (s, _) = call(&app, "POST", "/api/teams", Some(&max), Some(json!({"id": "nmfs", "car_category": "GT3"}))).await;
    assert_eq!(s, 201);
}
```

- [ ] **Step 2:** `cargo test -p nmfs-server --test teams` → FAIL (`carCategory` still returned).
- [ ] **Step 3: Implement.** Migration: `ALTER TABLE teams DROP COLUMN car_category;`. Remove the field from `NewTeam` (serde ignores unknown keys), from the `INSERT`, and from both `SELECT`s; `lineups(rows: Vec<(String, Option<String>)>)` emits `{"id", "myRole"}`.
- [ ] **Step 4:** `cargo test -p nmfs-server` → all pass.
- [ ] **Step 5: Commit** `Server: teams have no car category`.

### Task 2: Bridge — team list without category

**Files:**
- Modify: `bridge-rs/app/src-tauri/src/api.rs` (`Lineup`, its test at ~line 120)
- Modify: `bridge-rs/app/ui/src/screens/TeamPicker.tsx:42`
- Regenerated: `bridge-rs/app/ui/src/bindings/Lineup.ts` (by `cargo test -p nmfs-bridge --test commands`)
- Test: any UI test fixture with `carCategory` (`App.test.tsx`, screen tests)

**Interfaces:**
- Consumes: Task 1 response shape.
- Produces: `Lineup { id: String, my_role: String }`, TS `{ id: string, myRole: string }`.

- [ ] **Step 1:** In the `api.rs` test, serve `[{"id": "nmfs-24h", "myRole": "LEADER"}]` and expect `Lineup { id: "nmfs-24h".into(), my_role: "LEADER".into() }`.
- [ ] **Step 2:** `cargo test -p nmfs-bridge --lib api` → FAIL to compile.
- [ ] **Step 3:** Remove `car_category`; TeamPicker line shows `{t.myRole || "membre"}` only; run `cargo test -p nmfs-bridge --test commands` to rewrite `Lineup.ts`; drop `carCategory` from UI fixtures.
- [ ] **Step 4:** `cargo test -p nmfs-bridge` and `cd app && npm test` → pass.
- [ ] **Step 5: Commit** `Bridge: team list without car category`.

### Task 3: Site — team without category, class from the game

**Files:**
- Modify: `site/src/api/client.ts` (`Lineup`, `createTeam`), `site/src/pages/Teams.tsx` (drop `CATEGORIES`, category select, badge), `site/src/dashboard/context.ts` (team type), `site/src/pages/Dashboard.tsx`, `site/src/pages/Demo.tsx`, `site/src/live/demo.ts` (`DEMO_TEAM`), `site/src/dashboard/DriverColumn.tsx`, `site/src/views/StrategyView.tsx`, `site/src/views/RaceControlView.tsx`, `site/src/engine/inputs.ts`
- Test: `site/src/engine/inputs.test.ts`, `site/src/api/client.test.ts`, `site/src/pages/app.test.tsx`, `site/src/dashboard/dashboard.test.tsx`

**Interfaces:**
- Produces: `Lineup = { id: string; myRole: TeamRole | null }`; `createTeam(t: { id: string; password?: string })`; `TeamInfo = { members: string[] }`; dashboard context `team: { id: string; role: TeamRole | null }`; `export function playerClass(s: LiveState): string` in `inputs.ts` (player vehicle's `class` from `field`, `''` if none).
- `StrategyInput.carCategory`, `isHypercar`, `isLMGT3` stay; they are fed from `playerClass(s)`. `usesVE` becomes: `isHybridCategory(playerClass(s)) || averages.ve_per_lap > 0 || raceSettings(s, plan).values.ve_per_lap > 0` (the last term lands in Task 4; here use `plan.race.ve_per_lap > 0`).

- [ ] **Step 1: Write the failing test** in `inputs.test.ts`:

```ts
test('class_comes_from_player_vehicle', () => {
  // field whose player vehicle has class 'LMGT3' → isLMGT3 true, isHypercar false, carCategory 'LMGT3'
  // same state with no is_player vehicle → carCategory '', and useVE false while plan.race.ve_per_lap is 0
})
```

- [ ] **Step 2:** `cd site && npm test -- inputs` → FAIL.
- [ ] **Step 3:** Implement `playerClass`, remove `carCategory` everywhere listed above, remove the category from the team form and lists.
- [ ] **Step 4:** `npm run lint && npm run typecheck && npm test` → pass.
- [ ] **Step 5: Commit** `Site: teams have no car category; the class comes from the player's car`.

### Task 4: Site — race settings from the game, manual by default

**Files:**
- Modify: `site/src/engine/inputs.ts` (new `raceSettings`; replace every `plan.race.<key>` read for the five keys below, and `pitTime`)
- Modify: `site/src/views/strategy/RaceSettings.tsx`, `site/src/views/StrategyView.tsx:67`
- Test: `site/src/engine/inputs.test.ts`, a RaceSettings test next to the view (`site/src/views/strategy/RaceSettings.test.tsx`)

**Interfaces:**
- Produces, in `inputs.ts`:

```ts
export interface EffectiveRaceSettings {
  values: RaceSettings            // from '../strategy/plan'
  fromGame: Set<keyof RaceSettings>
}
export function raceSettings(s: LiveState, plan: RacePlan): EffectiveRaceSettings
```

- Mapping (game value used only when finite and > 0):
  - `duration_h` ← `field.session.end_s / 3600`
  - `tank_l` ← `car.fuel_capacity_l`
  - `fuel_per_lap` ← `env.expected_fuel_per_lap`
  - `ve_per_lap` ← `env.expected_ve_per_lap`
  - `pit_time_s` ← `pitTimeSeconds(env)`
  - `drive_min_s`, `drive_max_s` ← always `plan.race`
- `RaceSettings` view gets a new prop `fromGame: Set<keyof RaceSettings>` and shows `values` (not `plan.race`) for those keys.

- [ ] **Step 1: Write the failing tests.**

```ts
test('game_values_replace_manual', () => {
  // car.fuel_capacity_l 75, env.expected_fuel_per_lap 2.9, expected_ve_per_lap 8, pit_estimate.total 42, end_s 21600
  // → values { duration_h: 6, tank_l: 75, fuel_per_lap: 2.9, ve_per_lap: 8, pit_time_s: 42, drive_* from plan }
  // → fromGame has exactly those five keys
})
test('zero_or_missing_game_values_fall_back_to_manual', () => {
  // car null, env null, field null → values equal plan.race, fromGame empty
  // fuel_capacity_l 0, end_s 0, expected_fuel_per_lap 0 → manual for those keys
})
```

In `RaceSettings.test.tsx`:

```ts
test('game_field_is_locked_and_tagged', () => {
  // render with fromGame = {'tank_l'}, values.tank_l 75, plan.race.tank_l 90
  // the "Réservoir (L)" input shows 75, is disabled, and « jeu » is visible next to it
  // "Durée d'arrêt (s)" (not in fromGame) is enabled; editing it calls edit()
})
```

- [ ] **Step 2:** `npm test -- inputs RaceSettings` → FAIL.
- [ ] **Step 3: Implement** `raceSettings`; in `strategyInputs`, `cautionInputs` and the other builders read `fuelCons`, `veCons`, `tankCapacity`, pit time and `fuelMax` fallbacks from it (keep measured averages first, e.g. `s.averages.fuel_per_lap ?? settings.values.fuel_per_lap`); `usesVE` uses `settings.values.ve_per_lap > 0`; `fuelToAdd` takes the tank from `raceSettings` instead of `plan.race.tank_l`. StrategyView computes `raceSettings(state, plan)` and passes `values`/`fromGame` to the window; locked inputs are `disabled` with the « jeu » tag; the hint text adds « Les valeurs marquées jeu viennent de LMU. »
- [ ] **Step 4:** `npm run lint && npm run typecheck && npm test && npm run build` → pass.
- [ ] **Step 5: Commit** `Site: race settings come from the game when it sends them, manual otherwise`.

### Task 5: Check in the running stack

- [ ] **Step 1:** Restart local server (`DATABASE_URL=postgres://postgres@127.0.0.1:5433/nmfs`, migration 0002 applies), site (`npm run dev`), bridge (`npm run tauri dev`).
- [ ] **Step 2:** On http://localhost:5173: create a team (no category field), open the demo (`/demo`): settings window shows « jeu » on tank, fuel, pit time and duration (the demo sends no energy estimate: energy stays manual); drive times editable.
