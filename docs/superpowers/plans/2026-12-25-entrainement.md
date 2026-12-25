# Entraînement : plan d'action

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`).

**But :** faire du mode Seul un vrai outil d'entraînement : préparer des essais, comparer des séries, en tirer une stratégie, et créer des setups.

**Architecture :** le bridge annonce chaque départ des stands avec la voiture, les pneus, l'essence et le setup. Le serveur garde ces départs, les notes et les essais. Le site découpe les tours en séries et fait les calculs, dans des fonctions pures comme le reste de `site/src/engine/`.

**Stack :** Rust 2024, axum 0.8, sqlx 0.9 (SQLite), React 19, Vitest.

**Spec :** [les trois modes](../specs/2026-12-25-trois-modes-design.md), partie « Entraînement ». À faire après [le mode Seul](2026-12-25-mode-seul.md).

## Contraintes globales

- Celles du plan « mode Seul » : langue, commits, pas de push.
- Un calcul sans assez de données affiche `WAITING` ou « pas concluant », jamais un chiffre inventé.
- Un fichier de setup existant n'est jamais modifié, remplacé ni supprimé.
- Les routes qui écrivent des setups n'existent que si `Config.setups_dir` est rempli, ce que seule l'appli en mode Seul fait.
- Un ancien bridge ou un ancien serveur continue de marcher : les champs ajoutés sont facultatifs.

## Points à surveiller

1. **Retour direct au garage (Échap) au milieu d'un tour.** Le tour coupé ne fausse ni la série d'avant, ni celle d'après. Test `escape_to_garage_starts_a_new_run` (tâche 3).
2. **Deux séries avec des charges d'essence très différentes.** L'écran le signale à côté de l'écart. Test `warns_when_fuel_differs` (tâche 3).
3. **Pluie pendant une seule des deux séries.** La comparaison est marquée « conditions différentes ». Test `warns_when_track_was_wet` (tâche 3).
4. **Un setup d'une autre voiture.** La création l'annonce et garde la voiture d'origine. Test `new_setup_keeps_its_car` (tâche 7).
5. **Un nom de setup avec `..`, `/` ou un nom réservé de Windows.** Refusé avec un message clair. Test `setup_name_cannot_leave_folder` (tâche 7).

---

## Écarts décidés pendant l'exécution

Le code a avancé depuis l'écriture du plan.

- La migration s'appelle `0005_training.sql` et crée les deux tables, `runs` et `tests`.
- `RunStarted.setup` est une liste de `SetupValue` : le garage était déjà lu. La tâche 6 ne garde que la comparaison.
- Pas de `Snapshot.runs` : `SiteEvent::RunStarted { session_id, first_lap }` prévient la page, qui relit `/training`. Un ami ne reçoit donc jamais un setup par ce chemin.
- La note d'une série passe par `PATCH`, déjà autorisé, au lieu de `PUT`.
- Traverser la voie des stands sans s'arrêter ne commence pas une série.
- Mesuré dans le jeu : le premier tour de sortie porte le numéro 0 et n'est pas enregistré ; après un arrêt, la voiture sort déjà sur le tour suivant.
- `RunStarted.left_s` (horloge de la séance) distingue une nouvelle sortie dans le même tour d'un message renvoyé après une coupure.
- Les amis ne voient pas les essais. Un essai se supprime et se recrée, il ne se modifie pas.
- La comparaison porte sur deux séries de la même séance.
- « Utiliser pour la stratégie » : le rythme est ramené à des pneus neufs. Sans usure mesurable, le réglage de course reste (`tyre_deg_s` vaut alors `null`). Les chiffres d'un autre circuit sont signalés et pas utilisés. Le sec et le mouillé, ou deux voitures, ne se mélangent pas. Une course en cours garde ses propres mesures.
- Les noms des réglages et `setupDiff` sont dans `site/src/engine/setup.ts`. Les réglages se comparent par cran, sans l'essence, l'énergie, les arrêts ni la gomme.
- Restent les tâches 1 et 7 (créer un setup) : elles demandent le jeu lancé et un pilote au garage.

### Task 1 : relever ce que le jeu donne vraiment sur les setups

**Il faut Antoine et le jeu lancé.** Aujourd'hui, on sait lire trois valeurs du garage (`VM_STEER_LOCK`, `VM_FUEL_CAPACITY`, `VM_VIRTUAL_ENERGY`). Le reste est une hypothèse, et aucun fichier `.svm` n'existe sur ce PC. Les tâches 6 et 7 dépendent de cette mesure ; les tâches 2 à 5 n'en dépendent pas.

**Fichiers :** créer `crates/lmu-reader/tests/fixtures/rest/garage_full.json`, `server/tests/fixtures/setup.svm`, `docs/lmu-setups.md`.

- [ ] **Étape 1 :** au garage, enregistrer `GET http://localhost:6397/rest/garage/getPlayerGarageData`. Changer un seul réglage (l'aileron), enregistrer à nouveau, comparer.
- [ ] **Étape 2 :** dans le jeu, enregistrer ce setup sous « nmfs-test-a », puis avec l'aileron d'origine sous « nmfs-test-b ». Comparer les deux fichiers.
- [ ] **Étape 3 :** copier « nmfs-test-a » sous « nmfs-test-c » avec l'aileron changé à la main. Vérifier que le jeu le montre, le charge et affiche la bonne valeur. Essayer aussi une valeur hors limites, et noter ce que fait le jeu.
- [ ] **Étape 4 :** écrire dans `docs/lmu-setups.md` : clés, forme des valeurs, limites connues ou non, dossier par circuit, encodage, fins de ligne, et s'il faut quitter puis rouvrir le menu.
- [ ] **Étape 5 : décider.**
  - Le garage donne tout le setup → tâche 6 telle quelle. Sinon → la tâche 6 garde seulement le nom du setup, saisi par le pilote.
  - Le jeu charge « nmfs-test-c » → tâche 7. Sinon → la tâche 7 est abandonnée, et on le dit à Antoine.
- [ ] **Étape 6 :** commit « Docs: what LMU gives and accepts for car setups ».

### Task 2 : le bridge annonce chaque départ des stands

**Fichiers :** modifier `crates/protocol/src/bridge.rs`, `site.rs`, `app/src-tauri/src/race.rs`, `engine.rs`, `server/src/hub/team.rs`, `server/src/http/laps.rs` ; créer `server/migrations/0002_training.sql` ; tests dans `race.rs`, `server/tests/ws_bridge.rs`, `server/tests/laps.rs`.

**Interfaces produites :**
```rust
pub struct RunStarted {            // BridgeMessage::RunStarted, SiteEvent::RunStarted
    pub session_id: String,
    /// Number the lap in progress will have in `LapCompleted`.
    pub first_lap: u32,
    pub vehicle: String,
    pub class: String,
    pub compound: Option<String>,
    pub fuel_l: Option<f64>,
    pub wetness: Option<f64>,      // SessionInfo::wetness_avg
    pub setup: Option<BTreeMap<String, String>>,   // filled by task 6
}
```
- Table `runs` : clé `(session_id, first_lap)`, les champs ci-dessus, plus `name`, `note`, `test_id`.
- `Snapshot.runs: Vec<RunStarted>` (`#[serde(default)]`).
- `GET /api/sessions/{id}/training` → `{ laps: LapRecord[], runs: Run[] }`, où `Run` est `RunStarted` avec `name`, `note` et `test_id`.
- `PUT /api/sessions/{id}/runs/{first_lap}` avec `{ name, note }` (80 et 2000 caractères au plus) ; crée la ligne si la séance date d'avant.

- [ ] **Étape 1 : tests.** `run_starts_when_leaving_pits` ; `run_starts_again_after_escape_to_garage` ; `driving_through_pit_lane_is_one_run` ; `only_the_player_car_counts` ; `run_is_stored_once_after_reconnect` ; `training_returns_laps_and_runs` ; `run_note_limits` ; `other_team_gets_403`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter**, puis régénérer les bindings TypeScript.
- [ ] **Étape 4 :** `cargo test --workspace` → tout passe.
- [ ] **Étape 5 :** commit « Bridge, Server: every run out of the pits is recorded with its car, tyres and fuel ».

### Task 3 : mesurer et comparer les séries

**Fichiers :** créer `site/src/engine/runs.ts` et `runs.test.ts` ; déplacer le calcul de pente de `tyreDeg.ts` dans une fonction exportée, réutilisée ici.

**Interfaces produites :**
```ts
export interface RunStats {
  session: string; firstLap: number; lastLap: number; run: Run | null
  /** Valid laps, without the out-lap, pit laps, or laps slower than 1.07 × the median. */
  clean: number
  bestS: number | null; medianS: number | null
  /** Median distance to the median: how regular the laps are. */
  spreadS: number | null
  fuelPerLap: number | null; vePerLap: number | null
  wearPctPerLap: number | null; degS: number | null
}
export function splitRuns(laps: LapRecord[], runs: Run[]): RunStats[]
export type Verdict = 'a' | 'b' | 'inconclusive'
export interface RunComparison { deltaS: number | null; verdict: Verdict; warnings: ('few_laps' | 'fuel' | 'wet' | 'car')[] }
export function compareRuns(a: RunStats, b: RunStats): RunComparison
```

**Règles :** une série commence au tour d'un `RunStarted` ; sans lui (anciennes séances), après un tour de stands. Il faut 5 tours propres de chaque côté, sinon `few_laps` et `inconclusive`. L'écart compte s'il dépasse `max(0.1, spreadA, spreadB)` secondes. Avertissements : `fuel` au-delà de 10 L d'écart au départ, `wet` si l'humidité diffère de plus de 0,05, `car` si la voiture diffère (alors `inconclusive`).

- [ ] **Étape 1 : tests.** `splits_on_run_started` ; `splits_old_sessions_on_pit_laps` ; `escape_to_garage_starts_a_new_run` ; `slow_and_deleted_laps_do_not_count` ; `small_gap_is_inconclusive` ; `clear_gap_names_the_faster_run` ; `four_laps_are_not_enough` ; `warns_when_fuel_differs` ; `warns_when_track_was_wet` ; `other_car_is_inconclusive`.
- [ ] **Étape 2 :** `npm test -- runs` dans `site/` → ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** `npm test` → tout passe, `tyreDeg` compris.
- [ ] **Étape 5 :** commit « Site: runs measured and compared, with an honest verdict ».

### Task 4 : l'onglet Entraînement et les essais

**Fichiers :** créer `site/src/views/TrainingView.tsx`, `site/src/views/training/{RunList,RunCompare,Tests}.tsx`, `server/src/http/training.rs` ; modifier `dashboard/DashboardShell.tsx`, `prefs.ts`, `dashboard/context.ts`, `api/client.ts`, `live/store.ts`, `live/demo.ts`, `views/TracesView.tsx` ; tests `site/src/views/training/training.test.tsx`, `server/tests/training.rs`.

**Interfaces produites :**
- Table `tests` : `id`, `team_id`, `goal` (`pace`, `long_run`, `saving`, `setup`), `name`, `laps`, `state` (`todo`, `active`, `done`). Un seul essai actif par équipe.
- `GET` et `POST /api/teams/{id}/tests`, `PATCH` et `DELETE /api/tests/{id}`. Quand un `RunStarted` arrive, le serveur y rattache l'essai actif et le passe à `done`.
- `TabId` gagne `'training'`, onglet « Entraînement ». C'est l'onglet par défaut en mode Seul ; un choix déjà enregistré est respecté.
- `DashboardValue.training: { sessions, load(sessionId), saveNote, tests }`.

```
┌ Essais ───────────────┐ ┌ Séries · Spa · aujourd'hui ───────────────────────┐
│ ▶ Relais long  15 t.  │ │ ☑ 1  Base        8 t.  2:18,4  ±0,2  3,1 L  1,2 % │
│   Setup aileron 6 t.  │ │ ☑ 2  Aileron +1  7 t.  2:18,0  ±0,2  3,1 L  1,3 % │
│ [Ajouter un essai]    │ │ ☐ 3  Relais long 15 t. 2:19,1  ±0,3  3,0 L  1,2 % │
└───────────────────────┘ └───────────────────────────────────────────────────┘
┌ 1 contre 2 ───────────────────────────────────────────────────────────────┐
│ La série 2 est plus rapide de 0,4 s au tour.   [Voir les meilleurs tours] │
└───────────────────────────────────────────────────────────────────────────┘
```

- [ ] **Étape 1 : tests serveur.** `one_active_test_per_team` ; `active_test_joins_next_run` ; `tests_are_private_to_the_team`.
- [ ] **Étape 2 : tests site.** `lists_runs_with_stats` ; `comparison_says_inconclusive` ; `best_laps_open_in_telemetry` (Télémétrie s'ouvre sur les deux tours) ; `running_test_shows_laps_done` ; `note_is_saved_on_blur` ; `solo_opens_on_training` ; `empty_state_explains_what_to_do`.
- [ ] **Étape 3 :** ÉCHEC des deux côtés.
- [ ] **Étape 4 : implémenter** avec les composants de `site/src/ui/`. Remplir aussi la démo.
- [ ] **Étape 5 :** `cargo test -p nmfs-server` ; dans `site/` : `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` → tout passe. Regarder l'onglet dans la démo, en large et à 900 px.
- [ ] **Étape 6 :** commit « Site, Server: training tab with tests, runs and their comparison ».

### Task 5 : une stratégie à partir de l'entraînement

**Fichiers :** modifier `site/src/strategy/plan.ts`, `engine/scenario.ts`, `engine/runs.ts`, `views/training/RunCompare.tsx`, `views/strategy/Scenarios.tsx`, `views/StintsView.tsx` ; tests à côté.

**Interfaces produites :**
- `RacePlan.measured: Measured | null`, lu par `parsePlan` (absent → `null`) :
  ```ts
  export interface Measured { track: string; vehicle: string; laps: number; lap_time_s: number; tyre_deg_s: number; fuel_per_lap: number; ve_per_lap: number }
  ```
- `measuredFrom(runs: RunStats[], track: string): Measured | null` : médianes pondérées par le nombre de tours propres ; `null` sous 5 tours propres, sans consommation ou avec deux voitures. Sans dégradation mesurée, garder `plan.race.tyre_deg_s`.
- `scenarioBase` : hors course, `measured` passe avant `averages` et avant les réglages. En course, rien ne change.

- [ ] **Étape 1 : tests.** `measured_feeds_scenarios_without_a_car` ; `race_in_progress_ignores_measured` ; `old_plan_without_measured_still_reads` ; `measured_needs_five_clean_laps` ; `banner_names_the_source` (« Mesuré à l'entraînement : Spa, 23 tours », bouton « Oublier ») ; `other_track_is_flagged`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.** Dans Entraînement, « Utiliser pour la stratégie » écrit `measured` avec les séries cochées, puis ouvre Stratégie. La durée de course se règle dans « Réglages de course », comme aujourd'hui.
- [ ] **Étape 4 :** `npm test`, `npm run lint`, `npm run typecheck` → tout passe.
- [ ] **Étape 5 :** commit « Site: race scenarios built from what practice measured ».

### Task 6 : le setup de chaque série

Selon la décision de la tâche 1.

**Fichiers :** modifier `crates/lmu-reader/src/rest.rs`, `app/src-tauri/src/race.rs`, `engine.rs` ; créer `site/src/engine/setupDiff.ts`, `site/src/views/training/SetupDiff.tsx` ; tests à côté.

**Interfaces produites :**
- `RestData.garage: Option<BTreeMap<String, String>>` : clé `VM_*` → `stringValue`. La route du garage passe de « une fois par séance » à toutes les 5 s, seulement voiture au garage.
- `RunStarted.setup` est rempli avec la dernière lecture faite avant le départ.
- `setupDiff(a, b): { key: string; label: string; a: string; b: string }[]`. Libellés français pour les clés relevées dans `docs/lmu-setups.md` ; une clé inconnue s'affiche telle quelle.

- [ ] **Étape 1 : tests.** `garage_values_are_read` (sur `garage_full.json`) ; `garage_not_polled_while_driving` ; `run_carries_the_last_garage_setup` ; `diff_lists_only_changes` ; `fuel_level_is_not_a_setup_change` ; `comparison_shows_setup_changes`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 :** `cargo test --workspace` et `npm test` → tout passe.
- [ ] **Étape 5 :** commit « Bridge, Site: each run keeps its setup, and shows what changed ».

### Task 7 : créer un setup

Seulement si le jeu charge un fichier modifié à la main (tâche 1, étape 5).

**Fichiers :** créer `server/src/setups/{mod,svm}.rs`, `server/src/http/setups.rs`, `site/src/views/training/SetupEditor.tsx` ; modifier `server/src/config.rs`, `server/src/embedded.rs`, `app/src-tauri/src/solo.rs` ; tests `server/tests/setups.rs` et à côté de l'écran.

**Interfaces produites :**
- `Config.setups_dir: Option<PathBuf>`, repris par `EmbeddedConfig`. L'appli le trouve dans les bibliothèques Steam (`libraryfolders.vdf`), sous `steamapps\common\Le Mans Ultimate\UserData\player\Settings`.
- `svm::Setup::parse(bytes: &[u8]) -> Result<Setup, SvmError>`, `Setup::to_bytes()`, `Setup::set(section, key, index: i32)`. Lire puis écrire sans modification redonne les mêmes octets.
- `GET /api/setups` (circuit, nom, voiture, date), `GET /api/setups/{track}/{name}`, `POST /api/setups/{track}` avec `{ from, name, changes }`. Un nom déjà pris renvoie 409.
- Le fichier est créé avec `create_new`, donc jamais par-dessus un autre.

- [ ] **Étape 1 : tests.** `parse_then_write_is_identical` ; `set_changes_one_line_only` ; `existing_setup_is_never_overwritten` ; `setup_name_cannot_leave_folder` (`..`, `/`, `\`, `CON`) ; `new_setup_keeps_its_car` ; `routes_absent_without_setups_dir` ; site : `editor_shows_changes_before_saving`, `name_taken_is_explained`.
- [ ] **Étape 2 :** ÉCHEC.
- [ ] **Étape 3 : implémenter.** L'éditeur part d'un setup existant, change les valeurs cran par cran, montre la liste des changements, puis demande un nom. Il propose ensuite d'ajouter un essai « setup » de 6 tours avec ce nom. Sans limites connues pour une valeur, l'écran le dit.
- [ ] **Étape 4 :** `cargo test --workspace` et `npm test` → tout passe.
- [ ] **Étape 5 : vérifier en vrai :** créer un setup, le charger dans le jeu, rouler une série, et retrouver le changement dans la comparaison.
- [ ] **Étape 6 :** commit « Site, Server: create a setup from an existing one ».
