# Partage direct entre PC : plan d'action

> **Pour les agents :** sous-skill requis : superpowers:executing-plans.

**But :** partager sa session en direct avec des amis, de PC à PC, sans serveur.

**Architecture :** le serveur embarqué donne un second routeur, en lecture seule. L'appli le sert dans une liaison iroh. Chez l'ami, un petit serveur local sert le site et relaie `/api` et `/ws` dans la liaison.

**Stack :** iroh 1.7 (`tls-ring`, `portmapper`), hyper 1, axum 0.8, React 19.

**Spec :** [partage direct](../specs/2026-12-25-partage-direct-design.md)

## Contraintes globales

- Celles du plan « mode Seul ». Le code et le secret n'apparaissent dans aucun journal.
- Aucune écriture possible par la porte des amis.
- Un fichier existant n'est jamais modifié, remplacé ni supprimé.
- Rien n'est envoyé avant que la liaison soit directe.

## Points à surveiller

1. **Mauvais code ou code tronqué** : message clair, sans attendre. Test `bad_codes_are_refused` (tâche 2).
2. **Secret faux** : la liaison est coupée sans rien livrer. Test `wrong_secret_sees_nothing` (tâche 2).
3. **Celui qui a ouvert s'en va** : les autres restent reliés. Test `others_stay_when_the_first_leaves` (tâche 2).
4. **Nom de setup `..\..\x.svm`, `CON.svm`** : refusé. Test `setup_names_cannot_leave_the_folder` (tâche 3).
5. **Même numéro de séance des deux côtés** : mes tours et ceux de l'ami ne se mélangent pas. Test `my_laps_join_the_friends_list` (tâche 2).

### Task 1 : la porte des amis (serveur)

**Fichiers :** créer `server/src/guest.rs`, `server/tests/guest.rs` ; modifier `lib.rs`, `embedded.rs`, `ws/site.rs`, `http/laps.rs`.

**Produit :**
- `guest::for_guest(SiteEvent, show_setup: bool) -> Option<SiteEvent>` : liste de ce qui passe ; stratégie et chat vidés de la copie initiale, `Env::setup` vidé si `!show_setup`.
- `Embedded::door(&self, since: Since, show_setup: Arc<AtomicBool>) -> Door { router: Router, token, team_id }`, avec `Since::LastSession` ou `Since::Always`.

- [ ] Tests : `guest_reads_the_last_session_only`, `guest_cannot_write`, `guest_never_gets_strategy_chat_or_hidden_setup`, `guest_token_is_refused_by_the_main_server`.
- [ ] Code, tests verts, commit.

### Task 2 : la liaison (appli)

**Fichiers :** créer `app/src-tauri/src/share/{mod,code,proxy}.rs`, `app/src-tauri/tests/share.rs`.

**Produit :**
- `code::Invite { id, relay, secret }` avec `encode() -> String`, `decode(&str) -> Result<Invite, String>`.
- `Share::start(ShareConfig) -> Result<Share, String>`, `join(code)`, `state() -> watch::Receiver<ShareState>`, `stop()`.
- `proxy::router(conn, mine: Door, token) -> Router` : `/api` et `/ws` vont chez l'ami ; ses séances et les miennes sont listées ensemble, les miennes préfixées `moi~`.

- [ ] Tests ci-dessus, plus `two_apps_see_each_other`. Code, commit.

### Task 3 : les setups

**Fichiers :** créer `app/src-tauri/src/setups.rs`, tests dans le module.

**Produit :** `game_settings_dir()`, `list(dir)`, `read(dir, id)`, `save_new(dir, track, name, from, bytes) -> Result<String, String>`.

- [ ] Tests `setup_names_cannot_leave_the_folder`, `saving_never_replaces`, `lists_svm_files_by_track`. Code, commit.

### Task 4 : l'écran

**Fichiers :** créer `app/ui/src/screens/Share.tsx` et son test ; modifier `App.tsx`, `Bar.tsx`, `api.ts`, `commands.rs`, `lib.rs`, `site/src/views/TracesView.tsx`.

- [ ] Tests : créer un partage, rejoindre, erreur affichée, « Voir », « Enregistrer », onglet absent en ligne ; `traces : une séance à moi est marquée « Moi »`. Code, commit.

### Task 5 : bout en bout

- [ ] Deux applis réelles sur ce PC avec deux dossiers de données, par le vrai rendez-vous. Regarder l'écran. Suites complètes, commit.
