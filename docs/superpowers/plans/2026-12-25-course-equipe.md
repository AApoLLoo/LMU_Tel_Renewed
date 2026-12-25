# Course en équipe, étape 2 : ouvrir, rejoindre, terminer

> **Pour les agents :** sous-skill requis : superpowers:executing-plans.

**But :** une course partagée par toute l'équipe (direct, stratégie, chat, tours), hébergée par l'appli d'un des pilotes, sans serveur ni domaine.

**Architecture :** l'hôte lance le serveur embarqué sur sa base d'équipe et le sert dans une liaison iroh. Chez chaque membre, un petit serveur local sert le site et relaie `/api` et `/ws` à l'hôte. Pour le reste de l'appli, c'est un serveur comme un autre, à l'adresse `127.0.0.1`.

**Stack :** iroh 1.7, axum 0.8, hyper 1, React 19. Aucune dépendance nouvelle.

**Spec :** [les trois modes](../specs/2026-12-25-trois-modes-design.md), partie « Liaison directe à la place des tunnels ».

## Contraintes globales

- Celles du plan « mode Seul ». Le code d'équipe, les clés et les jetons n'apparaissent dans aucun journal ni dans `config.json`.
- Liaison directe ou rien, comme le Partage.
- Les espaces ne se mélangent pas : base `equipe\nmfs.db`, tours en attente `laps\equipe-<hôte>`.
- Un seul hôte. S'il tombe, les membres attendent son retour et se reconnectent seuls, sans perdre les tours en attente.

## Points à surveiller

1. **L'hôte tombe puis revient** : même code, même jeton, les membres se reconnectent seuls. Test `members_come_back_after_the_host`.
2. **L'appli d'un membre redémarre sans l'hôte** : elle s'ouvre quand même, et se relie plus tard. Test `a_member_starts_without_the_host`.
3. **Deux pilotes du même nom** : le second est refusé avec un message clair. Test `one_name_one_driver`.
4. **Code du Partage collé ici, et l'inverse** : message clair. Test `the_two_codes_do_not_mix`.
5. **Changer de mode pendant une course** : refusé, il faut d'abord terminer ou quitter. Test `leaving_the_race_comes_first`.

### Task 1 : le serveur accueille des membres

**Fichiers :** `server/migrations/0003_member_pcs.sql`, `server/src/embedded.rs`, `server/src/config.rs`, `server/tests/embedded.rs`.

**Produit :** `EmbeddedConfig { pc: Option<String>, jwt_secret: Option<Vec<u8>>, .. }` ; `Embedded::enroll(&self, pc, name) -> Result<Pass, EnrollError>` ; `Pass { token, username, team_id }` ; `Embedded::members_router() -> Router` (tout le serveur, sans le site).

- [x] Tests `a_pc_keeps_its_account_when_renamed`, `a_kept_secret_keeps_the_tokens`. Code, commit.

### Task 2 : la liaison d'équipe

**Fichiers :** `app/src-tauri/src/team.rs`, `app/src-tauri/tests/team.rs` ; `share/{mod,code,http,proxy}.rs` ouverts au reste de l'appli.

**Produit :** `Host::start`, `Host::new_code`, `Host::stop(ended)` ; `Member::start`, `Member::join`, `Member::stop` ; `state() -> watch::Receiver<TeamLink>` chez les deux.

- [x] Tests des points 1 à 4, `strategy_and_laps_are_shared`, `a_new_code_shuts_the_old_one_out`, et `--ignored` par le vrai rendez-vous. Code, commit.

### Task 3 : le mode dans l'appli

**Fichiers :** `config.rs`, `commands.rs`, `lib.rs`, `shell.rs`, `site/src/solo.ts`, `app/src-tauri/tests/team_mode.rs`.

**Produit :** `Mode::Team`, `Config::hosting` ; commandes `team_open(name)`, `team_join(name, code)`, `team_leave()`, `team_new_code()`, `get_team()` ; événement `team`.

- [x] Tests `opening_then_restarting_opens_again`, `leaving_the_race_comes_first`, `the_team_space_is_its_own`. Code, commit.

### Task 4 : l'écran

**Fichiers :** `app/ui/src/screens/Team.tsx` et son test ; `App.tsx`, `Settings.tsx`, `SoloError.tsx`, `api.ts`.

- [x] Réglages : « Course en équipe » ouvre l'écran ouvrir / rejoindre ; onglet « Équipe » pendant la course. Tests, commit.

### Task 5 : bout en bout

- [x] Hôte et membre par le vrai rendez-vous, écrans regardés, suites complètes, README.
- [x] Installateur construit, installé et vérifié.
- [ ] Essai avec deux vrais PC sur deux connexions Internet.

Étape suivante, avec son propre plan : reprise automatique (Raft), copie sur chaque PC, consultation après la course.
