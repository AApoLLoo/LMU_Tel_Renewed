# Le Paddock, étape 2 : plan d'exécution

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development ou superpowers:executing-plans. Étapes en cases à cocher (`- [ ]`).

**But :** voir jusqu'à 4 garages sur une page, laisser une régie choisir quoi montrer, et se comparer à une équipe du Paddock qui est dans la même course.

**Architecture :**
- Le serveur ajoute à la carte d'un garage les voisins de classe et l'arrivée, et sait envoyer une visite allégée, sans historique.
- Le site gagne `/paddock/mur` et `/paddock/duel/<garage>`. La régie et le duel sont deux fonctions pures, testées sans écran.
- L'appli ne change pas : ses adresses `/pc/garages/…` transmettent déjà tout.

**Stack :** Rust 2024, axum 0.8, ts-rs, React 19, Vitest 5. Aucune nouvelle dépendance.

**Spec :** [docs/superpowers/specs/2026-12-26-paddock-etape-2-design.md](../specs/2026-12-26-paddock-etape-2-design.md)

## Contraintes globales

- Celles de l'[étape 1](2026-12-25-paddock.md#contraintes-globales) : 4 visiteurs par garage, niveaux inchangés, rien d'écrit chez les autres, textes en français, commentaires de code en anglais, commits par noms de fichiers terminés par `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Champs de protocole ajoutés facultatifs (`#[serde(default)]`) : une appli de l'étape 1 et une de l'étape 2 se comprennent dans les deux sens.
- Une donnée absente n'est jamais remplacée par un chiffre : `WAITING` ou une phrase.
- Durées de la régie : évènement 20 s, écran gardé 12 s au moins, tour des garages 30 s, bagarre sous 1,0 s depuis 3 s, arrêt jusqu'à 10 s après la sortie.
- Visite allégée : 0,23 Mbit/s au plus à 40 voitures, 100 Ko au plus à l'ouverture.

## Points à surveiller

1. **Un garage plein ou qui se ferme pendant que le mur est ouvert :** l'écran le dit, les autres continuent. Test `a_full_garage_does_not_stop_the_wall` (tâche 2).
2. **Deux courses sur le même circuit au même moment :** pas de duel si leur pilote n'est pas dans mon classement. Test `the_same_track_is_not_the_same_race` (tâche 4).
3. **Un relais entre deux pilotes laisse la carte vide un instant :** la régie annonce quand même le changement de pilote, et n'invente ni place perdue ni arrêt. Test `a_hole_in_the_cards_invents_nothing` (tâche 3).
4. **Une appli de l'étape 1 dans le Paddock :** sa carte n'a pas de voisins, le mur marche, sans bagarre. Test `an_older_card_is_understood` (tâche 1).
5. **Un pilote sans temps au tour (invalidé) dans l'historique :** la courbe de l'écart s'arrête là au lieu de sauter. Test `the_curve_stops_at_an_unknown_lap` (tâche 4).

---

### Tâche 1 : la carte et la visite allégée, au serveur

**Fichiers :**
- Modifier : `bridge-rs/crates/protocol/src/{paddock,site,lib}.rs`, `bridge-rs/server/src/garage.rs`, `bridge-rs/server/src/ws/site.rs`, liaisons TS générées, les tests qui écrivent un `Hello`
- Tests : `bridge-rs/crates/protocol/src/tests.rs`, `bridge-rs/server/src/garage.rs`, `bridge-rs/server/tests/guest.rs`

**Interfaces produites :**
```rust
pub struct GarageNear { pub driver: String, pub gap_s: f64 }          // la voiture voisine de la classe, en piste et dans le même tour
// GarageLive gagne : ahead: Option<GarageNear>, behind: Option<GarageNear>, finished: bool
// SiteRequest::Hello gagne : light: bool  (ni tours, ni historique ; voiture 2 fois par seconde)
```

- [ ] **Étape 1 : tests qui échouent.** `an_older_card_is_understood` (JSON de l'étape 1 → `ahead: None`, `finished: false` ; `Hello` sans `light` → `false`) ; `live_names_the_class_neighbours` (deux classes mêlées, voisin aux stands ou à un tour → absent, `gap_s` = différence des `gap_leader_s`) ; `a_light_visit_has_no_history` (un tour et un arrêt déjà faits : l'instantané n'a ni `laps` ni `field_history`, un nouveau tour n'arrive pas, la voiture arrive 3 à 5 fois en 2 s ; à Discret, toujours pas de voiture).
- [ ] **Étape 2 : les voir échouer**, puis écrire le minimum. Le filtre du niveau passe avant l'allègement.
- [ ] **Étape 3 :** `cargo test -p nmfs-server -p protocol` → tout passe. Liaisons TS régénérées. Commit.

### Tâche 2 : le mur

**Fichiers :**
- Créer : `site/src/live/useLiveStore.ts`, `site/src/paddock/Screen.tsx`, `site/src/pages/Wall.tsx`, `site/src/pages/wall.test.tsx`
- Modifier : `site/src/live/connection.ts` (`light`), `site/src/pages/{Dashboard,Visit,Paddock}.tsx`, `site/src/views/map/TrackMap.tsx` (`compact`), `site/src/App.tsx`, `site/src/protocol.ts`

**Interfaces produites :**
```ts
export function useLiveStore(o: { url: string; token: string; teamId: string; light?: boolean; makeSocket?; onRejected(reason, message): void }): { store: LiveStore; connection: RefObject<Connection | null> }
export interface Slot { garage: string | null; pinned: boolean }       // 'moi' : ma course
export interface WallChoice { screens: 1 | 2 | 4; auto: boolean; slots: Slot[] }   // localStorage 'nmfs.mur'
```

- [ ] **Étape 1 : tests qui échouent.** `the_wall_shows_the_garages_chosen` (4 écrans, un branchement allégé chacun, `light: true` envoyé) ; `my_race_costs_nobody_anything` (« Mon garage » se branche sur mon serveur) ; `a_full_garage_does_not_stop_the_wall` (refus → phrase à l'écran, nouvel essai après 10 s, les autres restent) ; `an_open_garage_shows_fuel_and_tyres`, `a_discreet_one_does_not` ; `the_choice_is_kept` (rechargement de la page).
- [ ] **Étape 2 :** les voir échouer, écrire, `npx vitest run`, `npx tsc -b`, `npx eslint src`. Commit.

### Tâche 3 : la régie

**Fichiers :** créer `site/src/paddock/director.ts`, `site/src/paddock/director.test.ts` ; modifier `site/src/pages/Wall.tsx`, `wall.test.tsx`

**Interfaces produites :**
```ts
export type EventKind = 'finish' | 'battle' | 'stop' | 'driver' | 'place' | 'best' | 'yellow'
export interface Shown { garage: string | null; pinned: boolean; since: number }
export interface Direction { /* mémoire interne */ shown: Shown[]; events: Map<string, { kind: EventKind; text: string; priority: number; since: number }> }
export function direct(before: Direction | null, garages: Garage[], slots: Slot[], auto: boolean, now: number): Direction
```

- [ ] **Étape 1 : tests qui échouent**, un par ligne du tableau de la spec (la phrase exacte est vérifiée), plus : `nothing_is_said_of_a_first_card`, `a_screen_is_kept_12_s`, `a_finish_does_not_wait`, `a_pinned_screen_never_moves`, `enough_screens_for_all_and_nothing_moves`, `quiet_garages_take_turns`, `a_hole_in_the_cards_invents_nothing`, `a_closed_garage_leaves_the_screen`, `two_garages_fighting_come_first`.
- [ ] **Étape 2 :** écrire `direct`, puis le brancher : interrupteur « Régie auto », « Épingler », raison à l'écran, cadre de l'écran concerné. Commit.

### Tâche 4 : le duel

**Fichiers :** créer `site/src/paddock/duel.ts`, `duel.test.ts`, `site/src/paddock/DuelLine.tsx`, `site/src/pages/Duel.tsx`, `site/src/pages/duel.test.tsx` ; modifier `site/src/views/WallView.tsx`, `site/src/paddock/GarageCard.tsx`, `site/src/pages/Paddock.tsx`, `site/src/App.tsx`

**Interfaces produites :**
```ts
export function rivalOf(live: GarageLive | null, field: Field | null): { v: FieldVehicle; sameClass: boolean } | null
export interface Side { v: FieldVehicle; paceS: number | null; stops: { lap: number; seconds: number | null }[]; sinceStop: number | null; next: NextStopGuess | null }
export interface DuelReading { me: Side; them: Side; /** > 0 : devant nous */ gapS: number | null; lapsApart: number; curve: GapSample[]; trend: ReturnType<typeof gapTrend> }
export function readDuel(field: Field, history: FieldHistory, them: number): DuelReading | null
```

- [ ] **Étape 1 : tests qui échouent.** `a_garage_in_my_race_is_found`, `the_same_track_is_not_the_same_race`, `another_class_is_no_duel`, `the_curve_goes_back_from_todays_gap`, `the_curve_stops_at_an_unknown_lap`, `a_lap_apart_has_no_gap`, `too_few_laps_wait`, `the_stops_are_counted_with_their_time` ; à la page : la ligne de l'onglet Direct, « Dans ta course » sur la carte, essence et pneus seulement si Ouvert, le rival parti.
- [ ] **Étape 2 :** écrire, vérifier, commit.

### Tâche 5 : l'essai complet

- [ ] Quatre applis sur ce PC et le mur dans un vrai navigateur : créer, rejoindre, 4 écrans, régie, garage qui se ferme, duel. Captures relues.
- [ ] Débit d'une visite allégée et poids d'une ouverture, à 40 voitures et 24 h d'historique, comparés aux objectifs.
- [ ] Mutations des règles principales : chacune fait échouer un test.
- [ ] Relecture de toute la branche, corrections, suites complètes.
