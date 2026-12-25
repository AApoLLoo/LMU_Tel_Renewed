# Course en équipe, étape 3 : reprise automatique

> **Pour les agents :** à exécuter avec superpowers:executing-plans, tâche par tâche.

**But :** si le PC hôte tombe, un autre PC de l'équipe reprend la course tout seul, sans perdre une donnée confirmée. Chaque PC garde une copie, consultable après la course.

**Architecture :** chaque écriture en base devient une liste d'instructions SQL, que la bibliothèque `openraft` fait accepter par la majorité des PC avant de l'appliquer partout dans le même ordre. Tous les PC font tourner le même code ; seul l'élu répond aux requêtes, les autres lui relaient les leurs. Le site et le bridge parlent toujours à `127.0.0.1:47801`.

**Spec :** [les trois modes](../specs/2026-12-25-trois-modes-design.md), puis [la conception du 13 décembre](../specs/2026-12-13-hebergement-equipe-design.md).

## Contraintes globales

- Rust 2024, axum 0.8, sqlx 0.9 (sqlite), `openraft` 0.10.2, iroh 1.7, React 19. Textes visibles en français, commentaires en anglais.
- Une réponse positive ne part qu'après l'accord de la majorité. Jamais deux hôtes qui écrivent.
- Aucune valeur qui varie d'un PC à l'autre dans une instruction répliquée : l'heure est fixée par l'hôte.
- Ni code, ni secret, ni jeton dans les journaux ou `config.json`.
- Les modes Seul et Serveur en ligne ne changent pas de comportement.

## Choix de Claude

- **Instructions SQL répliquées**, au lieu d'une commande écrite à la main par type d'écriture : le code des écritures garde sa forme.
- **Pas d'instantané Raft.** Le journal n'est jamais purgé pendant une course. Un PC qui arrive, ou trop en retard, reçoit une copie complète de la base et repart avec un nouveau numéro de nœud.
- **Votants : 1, 3 ou 5.** Sous 3 PC présents, l'hôte vote seul et la course ne s'arrête pas quand un membre part. Le nombre suit les présents, en continu.
- **L'ancien hôte qui revient ne reprend pas la main** : il suit le nouveau. Pas d'hôte attitré dans cette étape.
- **Copies divergentes :** l'ancienne est gardée à part, après confirmation.
- **Bascule en 7 s environ, pas en 2 :** battement toutes les 500 ms, élection après 2 à 4 s de silence, pour qu'une box chargée ne fasse pas changer d'hôte pour rien.
- **Le changement de votants se fait en deux étapes.** La reprise n'est annoncée prête qu'une fois la seconde confirmée, et un hôte qui quitte l'attend (2 s au plus).
- **Le code de n'importe quel PC ouvre la course.** Les jetons de connexion sont signés avec l'identifiant de la course : ils restent valables chez le nouvel hôte.

## Points à surveiller

1. Un hôte isolé, encore joignable depuis son propre PC, reçoit une écriture : elle échoue, elle n'est pas confirmée. `an_isolated_host_confirms_nothing`
2. Les bases sont identiques après plusieurs reprises. `copies_are_identical_after_takeovers`
3. Un tour fini pendant la bascule n'est pas perdu : le bridge le renvoie. `a_lap_during_the_takeover_is_kept`
4. Un PC absent longtemps revient après l'arrivée d'un nouveau PC devenu hôte. `a_late_pc_gets_a_new_copy`
5. L'ancien hôte redémarre pendant que la course continue ailleurs. `the_old_host_comes_back_as_a_member`

---

### Task 1 : toute écriture passe par `Store`

**Fichiers :** `server/src/store.rs` ; `error.rs`, `lib.rs`, `embedded.rs`, `cli.rs`, `retention.rs`, `http/{accounts,teams,laps}.rs`, `hub/team.rs`.

**Produit :** `Stmt::new(sql).bind(v)` ; `Store::local(db)` ; `Store::write(Vec<Stmt>) -> Result<Vec<u64>, StoreError>` (lignes touchées) ; `Store::lock()` pour lire puis écrire ; `StoreError::{Unavailable, Db}` ; `ApiError::Unavailable` (503, `Retry-After`).

- [x] Test `every_write_gives_its_own_time` : aucune colonne de date ne vient d'une valeur par défaut. Toutes les suites du serveur restent vertes. Commit.

### Task 2 : le vote

**Fichiers :** `server/migrations/0004_races.sql`, `server/src/replica/{mod,journal,machine,wire}.rs`, `server/tests/replica.rs`.

**Produit :** `Replica::{create, open, answer, write, leading, voters, copy_to, history, shutdown}` ; `trait Peers { call(&PcInfo, Vec<u8>) -> Result<Vec<u8>> }` ; `compare(mine, theirs) -> Standing::{Contained, Newer, Apart}`.

- [x] La suite de tests d'`openraft` passe sur le journal et la base.
- [x] Points 1, 2 et 4 avec des PC en mémoire. Commit.

### Task 3 : la liaison entre tous les PC

**Fichiers :** `app/src-tauri/src/team/` (remplace `team.rs`), `link.rs` (le bridge renvoie les tours de la séance à chaque connexion), `tests/team.rs`.

**Produit :** `Race::{open, join, resume, leave, end, restart, new_code, state}`, `origin`, `pass()`.

- [x] Points 3 et 5, `the_race_goes_on_when_the_host_dies`, `a_host_that_quits_hands_over`, `two_pcs_do_not_need_each_other`, et les tests de l'étape 2 adaptés. Commit.

### Task 4 : l'appli et l'écran

**Fichiers :** `commands.rs`, `team_keys.rs`, `config.rs`, `lib.rs`, `server/src/guest.rs`, `ui/src/screens/Team.tsx`, `App.tsx`, `api.ts`, `tests/team_mode.rs`.

- [x] État de la reprise (active, ou pourquoi pas), « Quitter » pour l'hôte sans terminer, « Repartir de ma copie », copie divergente à confirmer, consulter après la course en lecture seule. Commit.

### Task 5 : bout en bout

- [x] Trois PC simulés par le vrai rendez-vous, l'hôte coupé en roulant, écrans regardés ; suites complètes, README.
- [ ] Installateur construit, installé et vérifié.
