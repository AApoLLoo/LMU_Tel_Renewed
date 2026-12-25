# Appli de bureau : plan d'exécution

> **Pour les agents :** sous-skill requis : superpowers:subagent-driven-development ou superpowers:executing-plans. Étapes en cases à cocher (`- [ ]`).

**But :** une seule fenêtre avec le bridge et le site, une seule connexion, tout en local.

**Architecture :**
- La fenêtre `main` porte deux pages : `bridge` (l'interface React actuelle) et `site` (l'adresse `site_url`).
- Un module Rust `shell.rs` calcule leurs places, dépose le jeton et recrée la page du site quand la session change.
- L'interface du bridge gagne un bandeau de 48 px et décide si la colonne est ouverte.

**Stack :** Rust, Tauri 2.13 (option `unstable`), React 19, Tailwind 4, Vitest. Aucune nouvelle dépendance.

**Spec :** [docs/superpowers/specs/2026-12-24-appli-bureau-design.md](../specs/2026-12-24-appli-bureau-design.md)

**Essai de l'approche A, fait le 2026-12-24 :** réussi. Les deux pages suivent les tailles demandées et le redimensionnement. Le site lit le jeton déposé, y compris après fermeture et recréation de sa page sous le même nom. Une commande du bridge appelée par le site est refusée. Avec un site injoignable, la page du bridge reste. `get_webview_window("main")` ne trouve plus la fenêtre, `get_window("main")` oui.

## Contraintes globales

- Fenêtre 1280 × 800, minimum 900 × 600. Bandeau 48 px, colonne 420 px.
- Défauts : `server_url` = `http://127.0.0.1:8080`, `site_url` = `http://127.0.0.1:4173`.
- `productName` « NMFS » et identifiant `com.nmfs.bridge` inchangés. Le code de `site/` ne change pas.
- Seule la page `bridge` a des droits Tauri.
- `add_child` se bloque dans une commande synchrone ou un gestionnaire d'événement sous Windows : ne l'appeler que depuis `setup`, une commande `async` ou une tâche.
- Textes en français. Commits sur la branche `appli-bureau`, avec des chemins explicites (l'arbre contient des changements sans rapport). Messages « Bridge: … », terminés par `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- `cargo` se lance depuis PowerShell : sous Git Bash, le `link` d'Unix masque celui de Microsoft.

## Points à surveiller

1. **Site arrêté** : la page `bridge` et l'envoi continuent, et « Recharger le site » suffit une fois le site revenu. Vérifié à la main (tâche 4).
2. **Ancien jeton resté dans la page** après une déconnexion : il est effacé. Test `session_script_without_token_clears_it` (tâche 1).
3. **Nom d'équipe avec espace ou accent** : l'adresse est encodée. Test `site_start_encodes_team` (tâche 1).
4. **Adresse voisine** (`http://127.0.0.1:41730`, `http://127.0.0.1:4173.evil.fr`) : ce n'est pas le site. Test `other_origins_are_not_the_site` (tâche 1).
5. **Session expirée, colonne repliée** : la colonne s'ouvre sur l'écran de connexion. Test `opens_the_column_when_the_session_expires` (tâche 3).

---

### Tâche 1 : réglage `site_url` et logique pure

**Fichiers :**
- Créer : `bridge-rs/app/src-tauri/src/shell.rs` (tests unitaires dedans)
- Modifier : `src/config.rs`, `src/commands.rs` (`Core::set_options`, commande `set_options`), `src/lib.rs` (`pub mod shell`), `tests/commands.rs`, `app/ui/src/bindings/Config.ts` (généré)

**Interfaces produites :**
```rust
// config.rs
pub const DEFAULT_SITE_URL: &str = "http://127.0.0.1:4173";
// Config { …, pub site_url: String }
// commands.rs : Core::set_options(&mut self, record_laps: bool, debug: bool, server_url: String, site_url: String) -> Result<(), String>
//               Core::site_session(&self) -> (tauri::Url, Option<String>)   // adresse de départ, jeton
// shell.rs
pub struct Rect { pub x: f64, pub y: f64, pub w: f64, pub h: f64 }   // PartialEq, Debug
pub fn layout(w: f64, h: f64, open: bool) -> (Rect, Rect)             // (bridge, site)
pub fn site_start(site_url: &Url, logged_in: bool, team: Option<&str>) -> Url
pub fn same_site(site_url: &Url, url: &Url) -> bool                  // même origine
pub fn session_script(site_url: &Url, token: Option<&str>) -> String
```

- [ ] **Étape 1 : écrire les tests qui échouent**

`shell.rs` :
```rust
#[test]
fn layout_bar_and_column() {
    let r = |x, y, w, h| Rect { x, y, w, h };
    assert_eq!(layout(1280., 800., false), (r(0., 0., 1280., 48.), r(0., 48., 1280., 752.)));
    assert_eq!(layout(1280., 800., true), (r(0., 0., 420., 800.), r(420., 0., 860., 800.)));
    assert_eq!(layout(300., 20., true).1.w, 0.); // réduite : jamais négatif
    assert_eq!(layout(300., 20., false).1.h, 0.);
}
#[test]
fn site_start_encodes_team() {
    let s = Url::parse("http://127.0.0.1:4173").unwrap();
    assert_eq!(site_start(&s, true, Some("NMFS 24h/é")).as_str(), "http://127.0.0.1:4173/equipe/NMFS%2024h%2F%C3%A9");
    assert_eq!(site_start(&s, true, None).path(), "/equipes");
    assert_eq!(site_start(&s, false, Some("nmfs")).path(), "/");
}
#[test]
fn other_origins_are_not_the_site() {
    let s = Url::parse("http://127.0.0.1:4173").unwrap();
    let is = |u: &str| same_site(&s, &Url::parse(u).unwrap());
    assert!(is("http://127.0.0.1:4173/equipe/nmfs"));
    assert!(!is("http://127.0.0.1:41730/") && !is("http://127.0.0.1.evil.fr:4173/") && !is("https://127.0.0.1:4173/"));
}
#[test]
fn session_script_quotes_the_token() {
    let s = Url::parse("http://127.0.0.1:4173").unwrap();
    let js = session_script(&s, Some("a\"b"));
    assert!(js.contains(r#"location.origin==="http://127.0.0.1:4173""#));
    assert!(js.contains(r#"localStorage.setItem("nmfs.token","a\"b")"#));
}
#[test]
fn session_script_without_token_clears_it() {
    let s = Url::parse("http://127.0.0.1:4173").unwrap();
    assert!(session_script(&s, None).contains(r#"localStorage.removeItem("nmfs.token")"#));
}
```
`tests/commands.rs` : adapter les appels existants à `set_options`, puis ajouter à `set_options_rejects_bad_url` :
```rust
assert!(core.set_options(true, true, "https://exemple.fr".into(), "ftp://x".into()).is_err());
core.set_options(true, true, "https://exemple.fr".into(), "http://127.0.0.1:4173/".into()).unwrap();
assert_eq!(core.boot_state().config.site_url, "http://127.0.0.1:4173");
```
`config.rs` : `missing_file_gives_defaults` vérifie aussi `site_url`. Nouveau test `old_config_keeps_its_server` : un fichier `{"server_url":"https://a"}` donne `server_url == "https://a"` et `site_url == DEFAULT_SITE_URL`.

- [ ] **Étape 2 :** `cargo test -p nmfs-bridge` → échec de compilation (`shell` inconnu).
- [ ] **Étape 3 : implémenter.** `session_script` n'agit qu'une fois par page créée, avec un drapeau `sessionStorage` « nmfs.session », pour ne pas annuler une connexion faite sur le site. Les chaînes passent par `serde_json::to_string`. L'erreur d'adresse nomme le champ : « Adresse du serveur invalide (attendu : https://…) » ou « Adresse du site invalide (attendu : https://…) ». `Core::site_session` relit `site_url` et retombe sur `DEFAULT_SITE_URL` si le fichier contient une adresse illisible.
- [ ] **Étape 4 :** `cargo test -p nmfs-bridge --test commands -- --ignored export_bindings`, puis `cargo test -p nmfs-bridge` → tout passe.
- [ ] **Étape 5 :** commit « Bridge: site address setting, and the layout and session logic for the desktop window ».

### Tâche 2 : la fenêtre à deux pages

**Fichiers :** `src/shell.rs`, `src/lib.rs`, `src/commands.rs`, `Cargo.toml` (`tauri` avec `unstable`), `tauri.conf.json` (`"windows": []`), `capabilities/default.json` (`"webviews": ["bridge"]` à la place de `"windows"`)

**Interfaces :**
- Consomme : tout ce que produit la tâche 1.
- Produit :
```rust
// shell.rs
pub fn build_window(app: &tauri::App) -> tauri::Result<()>     // fenêtre « main » et page « bridge », colonne ouverte
pub fn apply_layout(window: &tauri::Window, open: bool)
pub fn open_site(app: &AppHandle, core: &Core)                 // ferme la page « site » et la recrée ; erreur → journal
// commands.rs : AppState gagne `pub panel_open: AtomicBool` (vrai au départ)
// commandes async : set_panel(open: bool), reload_site()
```

- [ ] **Étape 1 :** `build_window`, et `show_main` avec `get_window("main")`. L'événement `Resized` rappelle `apply_layout`.
- [ ] **Étape 2 :** `open_site`. `on_navigation` n'accepte que `same_site`. L'appeler au démarrage, puis après `login`, `logout`, `choose_team`, et aux deux endroits qui émettent `auth-expired`. Dans `set_options`, l'appeler seulement si `site_url` a changé.
- [ ] **Étape 3 :** déclarer `set_panel` et `reload_site` dans `generate_handler!`.
- [ ] **Étape 4 :** `cargo test -p nmfs-bridge` passe et `cargo build -p nmfs-bridge` compile sans avertissement.
- [ ] **Étape 5 :** commit « Bridge: one window holds the bridge and the site, signed in once ».

### Tâche 3 : le bandeau et la colonne

**Fichiers :**
- Créer : `bridge-rs/app/ui/src/screens/Bar.tsx`
- Modifier : `App.tsx`, `api.ts`, `screens/Settings.tsx`, `screens/Login.tsx`, `screens/TeamPicker.tsx` ; tests `App.test.tsx`, `Settings.test.tsx`

**Interfaces :**
- Consomme : les commandes `set_panel`, `reload_site` et `set_options` avec `siteUrl`.
- Produit : `api.setPanel(open: boolean)`, `api.reloadSite()`, `api.setOptions(recordLaps, debug, serverUrl, siteUrl)`, et
```ts
Bar({ state, update, onInstall, onOpen }: { state: UiState; update: { version: string } | null; onInstall: () => void; onOpen: () => void })
```

- [ ] **Étape 1 : écrire les tests qui échouent** dans `App.test.tsx`. Les tests existants ouvrent d'abord la colonne avec le bouton « Bridge ».
  - `folds_to_the_bar_once_a_team_is_set` : au démarrage avec une équipe, `set_panel` reçoit `{ open: false }`, et le bandeau montre « Tour 47 » après `emit("ui-state", uiState())`.
  - `opens_and_folds_the_column` : « Bridge » envoie `{ open: true }`, « Replier » envoie `{ open: false }`.
  - `opens_the_column_when_the_session_expires` : après `auth-expired`, le dernier `set_panel` est `{ open: true }`, l'écran de connexion est là et « Replier » absent.
  - `shows_why_an_update_cannot_install_from_the_bar` : un refus de `install_update` ouvre la colonne, où le message s'affiche.
  - `reloads_the_site` : « Recharger le site » appelle `reload_site`.
  - `Settings.test.tsx`, `site_url_needs_apply` : « Appliquer » envoie `siteUrl: "https://b"`.
- [ ] **Étape 2 :** `npm test` dans `bridge-rs/app` → les nouveaux tests échouent.
- [ ] **Étape 3 : implémenter.** `open` vaut vrai tant que l'écran n'est ni `race`, ni `logs`, ni `settings`, sinon il suit le choix de l'utilisateur (replié par défaut). Un effet appelle `api.setPanel(open)`. `Bar` tire ses deux voyants de `bridgeStatus(state)`. Textes : « Pas de compte ? Crée-le sur le site, à côté. » et « Pour rejoindre une équipe, passe par le site, à côté. »
- [ ] **Étape 4 :** `npm test` et `npm run build` passent.
- [ ] **Étape 5 :** commit « Bridge UI: a bar over the site, the bridge's screens in a column ».

### Tâche 4 : tout lancer en local et vérifier

**Fichiers :** `bridge-rs/README.md` (section « Tout en local » et liste des outils)

- [ ] **Étape 1 :** documenter les commandes : base locale, `nmfs-server` avec `SITE_ORIGIN=http://127.0.0.1:4173`, `npm run build` puis `npx vite preview --host 127.0.0.1 --port 4173` dans `site/`, et l'appli.
- [ ] **Étape 2 :** lancer le tout, puis vérifier avec une capture d'écran à chaque point :
  - une seule connexion dans le bridge ouvre `/equipe/<id>` déjà connecté, avec le direct ;
  - redimensionner, replier, ouvrir ;
  - fermer la fenêtre, puis la rouvrir depuis l'icône près de l'horloge et par un second lancement ;
  - arrêter le site : le voyant du serveur reste vert ; le relancer puis « Recharger le site » ;
  - se déconnecter : le site revient à l'accueil, sans compte ;
  - changer d'équipe.
- [ ] **Étape 3 :** compiler l'installateur et noter s'il propose un raccourci sur le bureau.
- [ ] **Étape 4 :** arrêter ce qui a été lancé, puis commit « Docs: running the desktop app, the server and the site locally ».
