# Le Paddock, étape 3 : plan d'exécution

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development ou superpowers:executing-plans. Étapes en cases à cocher (`- [ ]`).

**But :** sceller un plan de course et le juger à l'arrivée, se battre sur un tour laissé dans le Paddock, et prêter son muret à un ami le temps d'un relais.

**Architecture :**
- Le serveur garde les scellés et l'invitation dans deux tables ; la tâche de l'équipe les ouvre et les ferme en lisant le classement. La carte du garage les montre.
- L'appli garde les fantômes et les fait passer de PC en PC ; elle écrit dans chaque demande de visite quel PC demande, et le serveur ouvre la stratégie et le chat au seul PC invité.
- Le site compare les plans dans une fonction pure, réutilise l'écran de Télémétrie pour les fantômes, et gagne un chat.

**Stack :** Rust 2024, axum 0.8, sqlx 0.9 (SQLite), ts-rs, iroh 1.7, React 19, Vitest 5. `flate2`, déjà utilisé par le serveur, sert aussi à l'appli. Aucune autre dépendance.

**Spec :** [docs/superpowers/specs/2026-12-26-paddock-etape-3-design.md](../specs/2026-12-26-paddock-etape-3-design.md)

## Contraintes globales

- Celles de l'[étape 1](2026-12-25-paddock.md#contraintes-globales) et de l'[étape 2](2026-12-26-paddock-etape-2.md#contraintes-globales) : niveaux inchangés, textes en français, commentaires en anglais, champs de protocole ajoutés facultatifs, commits par noms de fichiers terminés par `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Les migrations 0001 à 0006 ne changent pas. Toute écriture passe par `store` ; une date vient toujours d'une valeur liée, jamais de SQLite.
- Aucun code, passe ou secret dans un journal ni dans un fichier.
- Un plan scellé ne sort du serveur, pour un visiteur, qu'une fois ouvert.
- 10 défis, 1 tour par PC et par défi, 2 Mo par tour compressé, 30 jours de mémoire pour un tour retiré.

## Points à surveiller

1. **Le plan est scellé, puis l'hôte de la course change :** le scellé suit, et s'ouvre à l'arrivée chez le nouvel hôte. Test `a_seal_opens_at_the_flag` rejoué sur une tâche neuve (tâche 1).
2. **Deux arrêts à un tour d'écart, ou un tour d'entrée et un tour de sortie marqués « stand » :** un seul arrêt par passage. Test `stops_are_counted_as_stints_are` (tâche 1).
3. **L'auteur retire un tour pendant qu'un ami est absent :** le tour ne revient pas avec lui. Test `a_withdrawn_lap_stays_withdrawn` (tâche 3).
4. **L'invité a encore la page ouverte quand le relais finit :** sa liaison est coupée, il redevient un simple visiteur sans rien faire. Tests `the_stint_ends_the_invitation` (tâche 5) et `the_guest_becomes_a_visitor_again` (tâche 6).
5. **L'invité et le pilote changent le plan au même moment :** la règle de l'équipe vaut, le second reçoit le plan du premier. Test `the_engineer_edits_the_plan` (tâche 5).

---

### Tâche 1 : les scellés, au serveur

**Fichiers :**
- Créer : `bridge-rs/server/migrations/0007_seals.sql`, `bridge-rs/server/src/http/seals.rs`, `bridge-rs/server/tests/seals.rs`
- Modifier : `bridge-rs/crates/protocol/src/{paddock,lib}.rs`, `bridge-rs/server/src/{garage,guest,lib}.rs`, `bridge-rs/server/src/http/mod.rs`, `bridge-rs/server/src/hub/{team,state}.rs`, liaisons TS

**Interfaces produites :**
```rust
pub struct SealedPlan { pub stops: Vec<u32>, pub laps: u32 }   // stops : tours au bout desquels la voiture s'arrête
pub struct Seal {
    pub session_id: String, pub track: String,
    pub at_ms: i64, pub lap: u32,                              // tours faits au moment du scellé
    pub opened: bool, pub over: bool,                          // over : la course est finie pour cette voiture
    pub plan: Option<SealedPlan>,                              // None pour les autres garages tant qu'il est fermé
    pub stops: Vec<u32>, pub laps: u32,                        // ce qui a été fait
    pub class_position: Option<u32>,                           // à l'arrivée
}
// GarageCard gagne seal: Option<Seal>
// GET  /api/teams/{id}/seal        -> Option<Seal>   la dernière course scellée, plan compris
// POST /api/teams/{id}/seal        {session_id, lap, plan}   membre ; 409 si déjà scellée ; 422 hors course
// POST /api/teams/{id}/seal/open   {session_id}
```

- [x] **Étape 1 : tests qui échouent.** `a_plan_is_sealed_once` (second envoi → 409, séance d'essais → 422, arrêts non croissants ou avant `lap` → 422, plan de 400 arrêts → 422) ; `nobody_else_reads_a_sealed_plan` (carte : `opened: false`, `plan: None`, et aucun des nombres du plan dans son JSON ; garage Fermé : `seal: None` ; à soi : plan lisible) ; `a_seal_opens_at_the_flag` (classement avec `finish_status` 1 → ouvert, `over`, place notée ; tâche d'équipe neuve : même résultat, date d'ouverture inchangée) ; `another_session_opens_it` ; `opened_by_hand_it_is_not_over` ; `stops_are_counted_as_stints_are` (tours 29 et 30 marqués « stand » → un arrêt au tour 29 ; arrêt avant le scellé absent).
- [x] **Étape 2 :** les voir échouer, écrire le minimum, tout le serveur passe, liaisons TS régénérées. Commit.

### Tâche 2 : les scellés, au site

**Fichiers :**
- Créer : `site/src/engine/sealed.ts` et son test, `site/src/views/strategy/SealCard.tsx` et son test, `site/src/paddock/PlanLines.tsx`, `site/src/pages/Plans.tsx` et son test
- Modifier : `site/src/api/client.ts`, `site/src/dashboard/context.ts`, `site/src/pages/{Dashboard,Paddock}.tsx`, `site/src/views/StintsView.tsx`, `site/src/paddock/GarageCard.tsx`, `site/src/App.tsx`, `site/src/protocol.ts` ; appli : `bridge-rs/crates/protocol/src/paddock.rs` (`Garage.seal`), `bridge-rs/app/src-tauri/src/paddock/mod.rs`

**Interfaces produites :**
```ts
export interface Judged { planned: number[]; done: number[]; extra: number; meanGap: number | null; lapsGap: number }  // extra : arrêts faits − prévus
export function judge(seal: Seal): Judged | null                 // null tant que le plan est fermé
export function verdict(seal: Seal): string                      // la phrase sous la barre
export function planOf(data: StrategyData, currentLap: number): SealedPlan | null   // null si le plan ne va pas à l'arrivée
export function ranked<T extends { seal: Seal }>(all: T[]): { best: T | null; order: T[] }
export interface SealSource { load(): Promise<Seal | null>; seal(session: string, lap: number, plan: SealedPlan): Promise<unknown>; open(session: string): Promise<unknown> }  // DashboardValue.seals
```

- [x] **Étape 1 : tests qui échouent.** `judge` : même nombre d'arrêts, un de plus, un de moins, aucun arrêt ; `ranked` : le nombre d'arrêts passe avant l'écart, l'écart avant le total, un plan non terminé ou sans arrêt n'est jamais le meilleur, un seul plan terminé → `best: null` ; `verdict` : les phrases exactes ; `planOf` : arrêts restants seulement, plan coupé avant l'arrivée → `null`. Encart : `the_plan_is_sealed_in_two_clicks`, `outside_a_race_there_is_nothing_to_seal`, `an_unfinished_plan_says_why_it_waits`. Page : `the_plans_of_the_paddock_side_by_side`, `a_sealed_plan_shows_only_its_lap`.
- [x] **Étape 2 :** écrire, `npx vitest run`, `npx tsc -b`, `npx eslint src`, tests de l'appli. Commit.

### Tâche 3 : les fantômes, dans l'appli

**Fichiers :**
- Créer : `bridge-rs/app/src-tauri/src/paddock/ghosts.rs`
- Modifier : `bridge-rs/app/src-tauri/src/paddock/{mod,page}.rs`, `bridge-rs/app/src-tauri/Cargo.toml` (`flate2`), `bridge-rs/crates/protocol/src/{paddock,lib}.rs`, `bridge-rs/server/src/http/laps.rs` (mes meilleurs tours), `bridge-rs/app/src-tauri/tests/paddock.rs`, `bridge-rs/server/tests/laps.rs`

**Interfaces produites :**
```rust
pub struct Ghost { pub id: String, pub of: Option<String>, pub pc: String, pub name: String, pub track: String, pub class: String, pub vehicle: String, pub lap_time_s: f64, pub at_ms: i64, pub gone: bool }
pub struct GhostList { pub me: String, pub ghosts: Vec<Ghost>, pub problem: Option<String> }  // ceux dont le tour est là
pub struct BestLap { pub session_id: String, pub lap: u32, pub lap_time_s: f64, pub track: String, pub class: String, pub vehicle: String, pub at_ms: i64 }
// Page :       GET /pc/paddock/ghosts, PUT /pc/paddock/ghosts {of, track, class, vehicle, lap: LapUpload}, GET|DELETE /pc/paddock/ghosts/{id}
// Entre PC :   GET /paddock/ghosts, GET /paddock/ghosts/{id} ; Says gagne ghosts: u64 (empreinte de la liste, FNV-1a)
// Serveur :    GET /api/teams/{id}/bests -> Vec<BestLap>
```

- [x] **Étape 1 : tests qui échouent.** Unités de `ghosts.rs` : `an_older_or_forged_list_changes_nothing` (identifiant, temps, textes hors limites ; un tour dont l'auteur est moi et que je n'ai pas), `the_best_lap_replaces_mine`, `a_slower_lap_is_refused`, `another_class_is_refused`, `ten_challenges_at_most`, `a_withdrawn_challenge_takes_its_laps`, `gone_is_forgotten_after_30_days`, `an_unreadable_list_is_left_as_it_is`. Entre vraies applis : `a_lap_outlives_its_author` (A poste, B reçoit, A ferme, C arrive et reçoit de B), `a_withdrawn_lap_stays_withdrawn`, `the_list_travels_only_when_it_changes`, `a_lap_says_nothing_of_its_session` (ni `session_id`, ni nom du jeu dans ce qui part), `leaving_forgets_the_laps`. Serveur : `my_best_laps_by_track_and_class`.
- [x] **Étape 2 :** écrire, suites de l'appli et du serveur, liaisons TS. Commit.

### Tâche 4 : les défis, au site

**Fichiers :** créer `site/src/pages/Challenges.tsx`, `site/src/pages/Challenge.tsx`, `site/src/pages/challenges.test.tsx`, `site/src/engine/challenges.ts` ; modifier `site/src/api/client.ts`, `site/src/App.tsx`, `site/src/pages/Paddock.tsx`

**Interfaces produites :**
```ts
export interface Contest { challenge: Ghost; laps: Ghost[] /* du plus rapide au plus lent, le défi compris */ }
export function contests(all: Ghost[]): Contest[]                              // le plus récent d'abord
export function toPost(c: Contest, me: string, bests: BestLap[]): BestLap | null   // mon meilleur ici, s'il bat ce que j'ai envoyé
```

- [x] **Étape 1 : tests qui échouent.** `my_lap_is_offered_when_it_helps` (autre circuit, autre classe, plus lent que mon envoi : rien), `a_challenge_is_opened_from_my_best_laps`, `the_ranking_and_two_laps_side_by_side` (le meilleur sert de référence au mien), `a_lap_on_its_way_is_not_ranked`, `only_mine_can_be_withdrawn`.
- [x] **Étape 2 :** écrire, vérifier, commit.

### Tâche 5 : l'ingénieur, au serveur et dans l'appli

Changé en route : une seule porte, `/visite`. Là où cette tâche parle de `/ingenieur` et de son secret, c'est l'identité du PC, écrite par l'appli du garage, qui décide.

**Fichiers :**
- Créer : `bridge-rs/server/migrations/0008_engineers.sql`
- Modifier : `bridge-rs/crates/protocol/src/{paddock,lib}.rs`, `bridge-rs/server/src/{guest,garage,race,embedded}.rs`, `bridge-rs/server/src/http/garage.rs`, `bridge-rs/server/src/ws/site.rs`, `bridge-rs/server/src/hub/team.rs`, `bridge-rs/app/src-tauri/src/paddock/{mod,page}.rs`, `bridge-rs/app/src-tauri/src/{commands,team}.rs`
- Tests : `bridge-rs/server/tests/{guest,race}.rs`, `bridge-rs/app/src-tauri/tests/paddock.rs`

**Interfaces produites :**
```rust
pub struct GaragePc { pub id: String, pub name: String }
// GarageCard.engineer: Option<GaragePc> ; Garage.engineer, Garage.pcs: Vec<GaragePc> ; MyGarage.engineer
// GarageVisit.engineer: bool       je suis l'ingénieur de ce garage
// POST /api/teams/{id}/engineer {pc, name}, DELETE /api/teams/{id}/engineer   chef seulement
// guest::ENGINEER = "/ingenieur"
```

- [x] **Étape 1 : tests qui échouent.** `the_engineer_edits_the_plan` (reçoit stratégie et chat, écrit les deux sous « Léa (invité) », conflit de version comme un membre), `the_engineer_sees_no_more_than_that` (réglages, anciennes séances, écritures REST refusés), `a_visitor_does_not_open_the_other_door` (texte de visite sur `/ingenieur` et l'inverse → 401), `the_stint_ends_the_invitation` (en piste → fini à la sortie suivante ; aux stands → un relais complet ; nouvelle séance ; « Arrêter »), `only_the_leader_invites`. Entre applis : `only_the_invited_pc_gets_in` (le même texte depuis un autre PC est refusé), `the_engineer_of_a_team_follows_its_host`.
- [x] **Étape 2 :** écrire, suites complètes, liaisons TS. Commit.

### Tâche 6 : l'ingénieur et le chat, au site

**Fichiers :** créer `site/src/dashboard/Chat.tsx` et son test, `site/src/paddock/Engineer.tsx` ; modifier `site/src/live/{store,connection}.ts`, `site/src/dashboard/{context.ts,DashboardShell.tsx}`, `site/src/pages/{Dashboard,Visit,Paddock}.tsx`, `site/src/paddock/{GarageCard,MyGarage}.tsx`, `site/src/api/client.ts`

**Interfaces produites :**
```ts
// LiveState.chat: ChatLine[] ; Connection.sendChat(text: string)
// DashboardValue.chat?: { send(text: string): void; mine: string }   absent : pas de chat
export function useInvite(): …      // inviter, arrêter
```

- [x] **Étape 1 : tests qui échouent.** `chat_lines_arrive_and_are_counted`, `a_message_is_sent_and_the_field_emptied`, `alone_there_is_no_chat`, `inviting_asks_which_pc`, `the_banner_stops_the_invitation`, `the_engineer_gets_the_plan_and_the_chat`, `the_guest_becomes_a_visitor_again`.
- [x] **Étape 2 :** écrire, vérifier, commit.

### Tâche 7 : essai, mesures, relecture

- [x] Essai avec 5 applis : sceller, arriver, page Les plans ; lancer et relever un défi, auteur parti ; inviter, écrire, sortir des stands. Images relues à 1920 px et en fenêtre étroite.
- [x] Mesures : taille de la carte, débit d'une visite légère, taille et durée du passage d'un tour.
- [x] Mutations des règles principales, relecture de toute la branche, suites complètes, documents à jour. Commit.
