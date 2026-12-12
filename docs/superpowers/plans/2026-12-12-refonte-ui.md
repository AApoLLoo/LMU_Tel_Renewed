# Refonte de l'interface (site et bridge) : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** donner au site (muret de l'ingénieur) et au bridge (fenêtre du pilote) le style et l'ergonomie validés dans les maquettes.

**Architecture :** on pose d'abord les tokens (couleurs, polices, icônes) dans chaque appli et on restyle les composants de base. Ensuite on refait les écrans un par un. Côté site, les nouveaux calculs (fenêtre d'arrêt, tendance d'écart, ciel, temps jusqu'à la ligne, historique) sont des fonctions pures testées, dans `site/src/engine/` et `site/src/live/`. Les vues ne font qu'afficher.

**Tech Stack :** React 19, Tailwind 3 (site) et Tailwind 4 (bridge), Vitest + Testing Library, Tauri 2, `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, `lucide-react`.

**Spec :** [docs/superpowers/specs/2026-12-12-refonte-ui-design.md](../specs/2026-12-12-refonte-ui-design.md). Maquettes : [muret.html](../specs/2026-12-12-refonte-ui/muret.html) et [bridge.html](../specs/2026-12-12-refonte-ui/bridge.html), à ouvrir dans un navigateur. Elles font foi pour la mise en page, les espacements et les couleurs.

## Contraintes globales

- Tokens (spec §5.1), mêmes noms dans les deux applis :

| Token Tailwind | Valeur |
|---|---|
| `ink-deep` | `#07080d` |
| `ink-bg` | `#0b0d14` |
| `ink-card` | `#11141c` |
| `ink-raised` | `#1a1e28` |
| `line` | `rgba(238,240,245,0.08)` |
| `fg-1` | `#eef0f5` |
| `fg-2` | `#a3a9b8` |
| `fg-3` | `#7a8296` |
| `fbt` | `#3b7bf6` |
| `flag` | `#f2c94c` |
| `pos` | `#4cc38a` |
| `neg` | `#e5484d` |
| `best` | `#b48cf2` |
| `rain` | `#8fb0ff` |

- Couleurs des pilotes : palette par défaut `#5b8def`, `#e39b4c`, `#3fb89a`, `#c678dd`, `#e06c75`, `#d7ba7d`. Couleurs de classe : Hypercar `#d9434b`, LMP2 `#3d7fe0`, LMGT3 `#2fa66a`. Tricolore de signature : `#2563eb`, `#f1f1f1`, `#dc2626`.
- Polices : IBM Plex Sans (400/500/600) pour l'interface, IBM Plex Mono (400/500) avec `tabular-nums` pour tous les chiffres. Chargées par `@fontsource`, jamais depuis Google. On retire Chakra Petch et JetBrains Mono.
- Icônes : `lucide-react`, `size={16}`, `strokeWidth={1.5}`. Aucun émoji dans l'interface.
- Interdits (vérifiés par grep en tâches 5 et 13) : `italic`, `uppercase`, `tracking-wide*`, dégradés entre deux teintes, `shadow` coloré, `fbt-panel`, `fbt-band`, `.racing`, `.tricolore`.
- Rayons : 4 à 6 pour les pastilles et touches, 8 pour les boutons et champs, 12 à 14 pour les cartes. Grille de 4 px.
- Textes en français, en casse normale, sans point final sur les étiquettes et les boutons.
- Un état ne se lit jamais à la couleur seule : il y a toujours un texte. Le focus clavier est visible (anneau `fbt`).
- Les tests existants restent au vert. Un texte qui change se met à jour dans son test dans la même tâche.
- Chaque commit se termine par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Les messages suivent le style du dépôt (`Site: …`, `Bridge: …`).

Commandes de vérification :
- Site, depuis `site/` : `npm run typecheck && npm test && npm run lint && npm run build`.
- Bridge, depuis `bridge-rs/app/` : `npm test && npm run build`.

## Points de vigilance

Ce sont les cas que la spec implique sans les tester ailleurs. Chacun a son test dans la tâche indiquée.

1. **Course limitée en tours** (`end_s` null) : la frise se cale sur les tours (`max_laps`) au lieu du temps, et le ciel est omis. → tâche 11, test `strip_uses_laps_without_end_time`.
2. **Voiture arrêtée ou aux stands** (vitesse < 10 km/h) : pas de minuteur « ligne dans », mais le bandeau de décision s'affiche quand même. → tâche 7 (`timeToLine` renvoie null), tâche 12 test `banner_without_timer_when_stopped`.
3. **Aucune donnée encore reçue** (`lastDataAt` null) : ce n'est pas « bridge perdu », c'est « en attente du bridge », et les chiffres ne sont pas grisés. → tâche 10, test `no_stale_banner_before_first_data`.
4. **Plus de 6 pilotes, ou un pilote sans couleur dans le plan** : la palette recommence au début, et un pilote choisi dans le plan garde sa couleur. → tâche 1, test `driver_palette_cycles_and_plan_color_wins`.
5. **Bridge cumulant deux problèmes** (serveur coupé et jeu fermé) : le message du serveur passe en premier, et la chaîne montre les deux maillons. → tâche 3, test `server_error_wins_over_game_state`.

---

### Tâche 1 : site, tokens, polices, icônes et composants de base

**Fichiers :**
- Modifier : `site/package.json` (ajouter `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, `lucide-react` ; retirer `@fontsource/chakra-petch`, `@fontsource/jetbrains-mono`)
- Modifier : `site/src/main.tsx` (imports `@fontsource/ibm-plex-sans/{400,500,600}.css`, `@fontsource/ibm-plex-mono/{400,500}.css`)
- Modifier : `site/tailwind.config.js` (tokens du tableau, `fontFamily.sans = ['"IBM Plex Sans"', 'sans-serif']`, `fontFamily.mono = ['"IBM Plex Mono"', 'monospace']`)
- Modifier : `site/src/index.css` (corps : `bg-ink-bg text-fg-1 font-sans text-[13px] leading-5`, plus de fond radial ; supprimer `.fbt-band` et `.fbt-panel` ; ajouter `.tri` pour la signature tricolore, trois barres de 3×14 px avec 2 px d'écart)
- Modifier : `site/src/ui/Badge.tsx`, `Button.tsx`, `Card.tsx`, `Field.tsx`, `Kbd.tsx`, `Modal.tsx`, `Stat.tsx`, `Tabs.tsx`
- Modifier : `site/src/classes.ts` (`CLASS_COLOR` : hypercar `#d9434b`, lmp2 `#3d7fe0`, gt3 `#2fa66a` ; lmp3 et other inchangés)
- Modifier : `site/src/engine/inputs.ts` (`PALETTE` = palette des pilotes)
- Test : `site/src/engine/inputs.test.ts`

**Interfaces :**
- Produit : les classes Tailwind `bg-ink-*`, `text-fg-*`, `border-line`, `text-fbt`, etc., et la classe `.tri`.
- Produit : `Card({ title?, className?, children, ...section })`. La prop `variant` est supprimée : retirer `variant=` chez les appelants, et le dire dans le commit.
- Produit : `Button` garde `variant: 'primary' | 'secondary' | 'danger' | 'ghost'`.
  - `primary` : fond `fg-1`, texte `ink-bg`.
  - `secondary` : fond `ink-raised`, filet `line`.
  - `danger` : fond `neg`.
  - `ghost` : transparent.
  - Hauteur 36 px, rayon 8, `font-medium`, `transition-colors`.
- Produit : `Tabs` reste `{ tabs, current, onChange }`, avec l'onglet actif en `bg-ink-raised text-fg-1` et les autres en `text-fg-2`.
- Produit : `Stat({ label, value, tone? })`, avec l'étiquette en 12 px `fg-3` et la valeur en mono 18 px `font-medium`.

- [ ] **Étape 1 : écrire le test qui échoue**

```ts
test('driver_palette_cycles_and_plan_color_wins', () => {
  // 7 members, the 3rd one has a colour in the plan
  const drivers = driveInputs(stateWithMembers(7), { ...DEFAULT_PLAN, drivers: { m3: { color: '#123456' } } }, { members: ['m1','m2','m3','m4','m5','m6','m7'] }).drivers
  expect(drivers.map((d) => d.color)).toEqual(['#5b8def', '#e39b4c', '#123456', '#c678dd', '#e06c75', '#d7ba7d', '#5b8def'])
})
```

`stateWithMembers` est une petite fabrique locale au test, sur `createLiveStore()` et `demoSnapshot(4500)`. Seul `s.laps` compte pour `driveInputs`. L'index de couleur est la position du membre (`inputs.ts:60`) : le 4ᵉ membre prend la 4ᵉ couleur même si le 3ᵉ a la sienne dans le plan.

- [ ] **Étape 2 : lancer `npx vitest run src/engine/inputs.test.ts`.** Attendu : échec, l'ancienne palette est renvoyée.
- [ ] **Étape 3 : remplacer `PALETTE`, poser les tokens, polices et composants.** Restyler les 8 composants de `ui/` selon la maquette du muret : pas d'italique, pas de majuscules, pas de liseré coloré sur `Card` (rayon 14, `bg-ink-card`, filet `line`, padding 20, titre en 13 px `font-medium` `text-fg-1`).
- [ ] **Étape 4 : lancer la vérification du site.** Attendu : tout passe. Corriger les tests qui cherchaient un `variant` de `Card`.
- [ ] **Étape 5 : commit** `Site: IBM Plex, ink palette and quiet base components`.

### Tâche 2 : bridge, tokens, polices et icônes

**Fichiers :**
- Modifier : `bridge-rs/app/package.json` (ajouter `@fontsource/ibm-plex-sans`, `@fontsource/ibm-plex-mono`, `lucide-react`)
- Modifier : `bridge-rs/app/ui/src/main.tsx` (imports des polices, comme en tâche 1)
- Modifier : `bridge-rs/app/ui/src/theme.css` :
  - un bloc `@theme` avec `--color-ink-deep` … `--color-rain` (mêmes valeurs que le tableau) et `--font-sans` / `--font-mono` ;
  - la base en `bg-ink-bg text-fg-1` à 13 px ;
  - les champs : hauteur 40, rayon 8, `bg-ink-card`, bordure `rgba(238,240,245,.12)`, focus `border-fbt` plus un anneau à 20 % ;
  - suppression de `.racing`, `.tricolore`, `.tab`, `.tab-on`, `.card`, `.icon-btn` ;
  - ajout de `.tri`, `.btn-primary` (fond `fg-1`, texte `ink-bg`), `.btn` (secondaire), `.seg` / `.seg-on` (contrôle segmenté de la maquette), `.icon-btn` en 32×32 rayon 8.

**Interfaces :**
- Produit : les mêmes noms de tokens que le site, et les classes `.tri`, `.btn`, `.btn-primary`, `.seg`, `.seg-on`, `.icon-btn` utilisées par les tâches 3 à 5.

- [ ] **Étape 1 : poser les tokens et les classes.** Les écrans gardent leur structure. Les classes supprimées sont remplacées au plus simple dans les écrans pour que la compilation passe ; les tâches 3 à 5 refont ces écrans.
- [ ] **Étape 2 : lancer la vérification du bridge.** Attendu : tout passe.
- [ ] **Étape 3 : commit** `Bridge: IBM Plex and ink palette`.

### Tâche 3 : bridge, phrase d'état et chaîne Jeu → Bridge → Serveur

**Fichiers :**
- Créer : `bridge-rs/app/ui/src/status.ts`
- Test : `bridge-rs/app/ui/src/status.test.ts`

**Interfaces :**
- Consomme : `UiState` (`bindings/UiState.ts`), `formatAge` (`format.ts`).
- Produit :

```ts
export type Tone = "ok" | "info" | "idle" | "warn" | "error";
export type Link = { tone: "ok" | "idle" | "error"; text: string };
export interface BridgeStatus { tone: Tone; title: string; detail: string | null; game: Link; server: Link; action: "relogin" | null }
export function bridgeStatus(s: UiState): BridgeStatus;
```

Priorité : d'abord le serveur en erreur ou en cours de connexion, puis `presence_only`, puis l'état du jeu, et enfin tout va bien. Les textes exacts :

| Condition | tone | title | detail | game | server |
|---|---|---|---|---|---|
| `unauthorized` | error | Session expirée | Reconnecte-toi pour que l'équipe te reçoive. | selon le jeu | error « expirée » ; `action: "relogin"` |
| `refused` | error | Le serveur refuse la connexion | `sv.message` | selon le jeu | error « refusé » |
| `stopped` | error | Le bridge est arrêté | null | selon le jeu | error « arrêté » |
| `retrying` | error | L'équipe ne te reçoit plus | `Le serveur ne répond pas. Nouvel essai dans ${in_s} s. Continue de rouler : rien n'est perdu.` | selon le jeu | error « coupé » |
| `connecting` | warn | Connexion au serveur… | null | selon le jeu | idle « connexion » |
| `presence_only` | info | `${active_driver ?? "Un équipier"} roule, tu es en attente` | Ton bridge enverra tes données dès que tu prends le volant. | idle « spectateur » | ok « présence » |
| jeu `not_running` | idle | Lance Le Mans Ultimate | Le bridge démarre l'envoi dès que tu es en piste. | idle « fermé » | ok « connecté » |
| jeu `no_frames` ou `in_menu` | idle | Dans les menus, en attente de la piste | null | idle « menus » | ok « connecté » |
| en piste et connecté | ok | Tout passe, l'équipe te voit | `[pilote, track, SESSION[session]]` filtrés et joints par « · ». Pilote : « Tu es au volant » (`driving`), « Tu es aux stands » (`pit`), « Tu regardes » (`spectate`), « Pas au volant » (`idle`) | ok « en piste » | ok `formatAge(last_packet_age_ms)`, ou « connecté » si null |

« selon le jeu » veut dire : ok « en piste » si `on_track`, idle « menus » si `no_frames` / `in_menu`, idle « fermé » si `not_running`.

- [ ] **Étape 1 : écrire les tests qui échouent.** Une ligne du tableau par test, avec `uiState()` de `test-utils.ts`. Le test qui couvre deux problèmes à la fois :

```ts
it("server_error_wins_over_game_state", () => {
  const st = bridgeStatus(uiState({ game: "not_running", server: { kind: "retrying", in_s: 4 } }));
  expect(st.title).toBe("L'équipe ne te reçoit plus");
  expect(st.game).toEqual({ tone: "idle", text: "fermé" });
  expect(st.server).toEqual({ tone: "error", text: "coupé" });
});
```

- [ ] **Étape 2 : lancer `npx vitest run ui/src/status.test.ts`.** Attendu : échec, le module n'existe pas.
- [ ] **Étape 3 : implémenter `bridgeStatus`.**
- [ ] **Étape 4 : relancer.** Attendu : tout passe.
- [ ] **Étape 5 : commit** `Bridge: one status sentence and the game → bridge → server chain`.

### Tâche 4 : bridge, en-tête, écran Course et navigation

**Fichiers :**
- Modifier : `bridge-rs/app/ui/src/App.tsx`
- Modifier : `bridge-rs/app/ui/src/screens/Race.tsx`
- Supprimer : `bridge-rs/app/ui/src/components/StatusRow.tsx`
- Test : `bridge-rs/app/ui/src/screens/Race.test.tsx`, `bridge-rs/app/ui/src/App.test.tsx`

**Interfaces :**
- Consomme : `bridgeStatus` (tâche 3).
- Produit : `Race({ state, onRelogin }: { state: UiState; onRelogin: () => void })`.

Mise en page : maquette `bridge.html`, écrans 1 à 3.
- **En-tête** (48 px) : `.tri`, nom de l'équipe (`boot.team[1]`), « · » plus `boot.config.username`, et à droite les icônes `Settings` et `LogOut` (lucide) avec leurs `aria-label` actuels.
- **Mise à jour** : quand une mise à jour est disponible, un bouton `.btn` « Mise à jour {version} » avec l'icône `Download` apparaît dans l'en-tête et appelle `installUpdate`. Son erreur s'affiche sous l'en-tête, en 12 px `text-neg`. Le bandeau bleu disparaît.
- **Bloc d'état** :
  - fond teinté selon `tone`, à 10–12 % de `pos` / `neg` / `flag`, `ink-card` pour `info` et `idle` ;
  - une pastille plus `title` en 17 px `font-medium`, puis `detail` ;
  - la chaîne : trois nœuds (« LMU / Jeu », « PC / Bridge » en `fbt`, « FBT / Serveur ») et deux liens. Un lien est plein en `pos` pour `ok`, en pointillés `neg` pour `error`, en pointillés `fg-3` pour `idle`. Le texte du lien est en dessous, en mono 11 px ;
  - `action === "relogin"` ajoute le bouton « Se reconnecter », qui appelle `onRelogin`. App le branche sur `logout()`, qui ramène déjà à l'écran de connexion.
- **Chiffres** en grille de 3 : Position (`P3` plus la pastille de classe `${class_name} P${class_position}`), Tour, Relais, Carburant, Énergie, Conso, puis Dernier tour sur une ligne à part. Ils passent à 55 % d'opacité quand `tone === "error"`.
- **Tours en attente** : si `tone === "error"` et `laps_pending > 0`, une carte « {n} tours gardés sur ce PC, envoyés dès que la connexion revient » (au singulier : « 1 tour gardé sur ce PC, envoyé dès que la connexion revient »).
- **Pied du contenu** : « Tours enregistrés pour l'analyse » avec « tous envoyés » ou « {n} en attente ». Si `record_laps` est faux : « Enregistrement des tours désactivé ».
- **Navigation du bas** : `.seg` avec Course / Journal, en `aria-pressed` sur des boutons.

- [ ] **Étape 1 : mettre à jour les tests.**
  - `Race.test.tsx` : le premier test attend `/Léa roule, tu es en attente/`. Le second attend `"P3"`, `"41,2 L"`, `"3:31.442"`, `"0,2 s"` et `/2 en attente/`.
  - Ajouter `it("shows kept laps when the server is cut")`, avec `server: { kind: "retrying", in_s: 4 }` et `laps_pending: 3`, qui attend `/3 tours gardés sur ce PC/`.
  - Ajouter `it("offers to log in again when the session expired")`, qui clique sur « Se reconnecter » et vérifie que `onRelogin` est appelé.
  - `App.test.tsx` : le test de mise à jour clique sur `getByRole("button", { name: /Mise à jour 0.2.0/ })` au lieu de « Installer ».
- [ ] **Étape 2 : lancer `npm test`.** Attendu : ces tests échouent.
- [ ] **Étape 3 : implémenter App et Race, et supprimer `StatusRow`.**
- [ ] **Étape 4 : lancer la vérification du bridge.** Attendu : tout passe.
- [ ] **Étape 5 : contrôle visuel** avec `npm run tauri dev`, en comparant avec la maquette, écrans 1 à 3.
- [ ] **Étape 6 : commit** `Bridge: race screen answers "does the team receive me?"`.

### Tâche 5 : bridge, Connexion, Équipes, Réglages et Journal

**Fichiers :**
- Modifier : `bridge-rs/app/ui/src/screens/Login.tsx`, `TeamPicker.tsx`, `Settings.tsx`, `Logs.tsx`, `App.tsx`
- Test : `bridge-rs/app/ui/src/screens/Login.test.tsx`, `Logs.test.tsx`, créer `Settings.test.tsx`

**Interfaces :**
- Produit : `Settings({ boot, update, onChanged, onInstall, onChangeTeam, onBack }: { boot: BootState; update: { version: string } | null; onChanged: () => void; onInstall: () => void; onChangeTeam: () => void; onBack: () => void })`.
  - Les deux interrupteurs (`role="switch"`, `aria-checked`) appellent tout de suite `api.setOptions(record, debug, boot.config.server_url)`. En cas de succès, `onChanged()` (App rafraîchit `boot` sans changer d'écran). En cas d'échec, l'interrupteur revient à son état et l'erreur s'affiche.
  - L'adresse du serveur, dans un `<details>` « Avancé », a un bouton « Appliquer », le seul qui envoie l'URL.
  - En bas : `version {boot.version}`, et un bouton « Mise à jour {version} » si `update`.
  - Le bouton retour (`ChevronLeft`, `aria-label="Retour"`) appelle `onBack`.
- Produit : `Logs` garde `{ lines }` et `MAX_LINES`. Le filtre devient un `.seg` de trois boutons `aria-pressed` : Tout (tous les niveaux, debug compris), Alertes (`warn` et `error`), Erreurs (`error`). Chaque ligne a une pastille par niveau (`fg-3` info, `flag` warn, `neg` error, `fbt` debug). Le bouton Copier a l'icône `Copy`.

Textes :
- Connexion : titre « FBT Bridge », sous-titre « Envoie ta voiture au muret de ton équipe pendant que tu roules. », bouton « Se connecter », pied « Pas de compte ? Crée-le sur racetelemetrybyfbt.com ».
- Équipes : titre « Choisis ton équipe », phrase « Le bridge enverra tes données à l'équipe choisie. Tu pourras changer dans les réglages. », lignes de 52 px avec le rôle dessous et un chevron.
- Aides des réglages : « Pour l'analyse du rythme et de l'usure sur le site » et « À activer si on te le demande pour un bug ».

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `Settings.test.tsx` :
    - `toggles_apply_at_once` : un clic sur le switch « Enregistrer mes tours » appelle `invokeMock` avec `set_options` et la nouvelle valeur, puis `onChanged`.
    - `toggle_reverts_on_error` : `set_options` rejette, `aria-checked` revient à la valeur initiale et le message d'erreur est affiché.
    - `server_url_needs_apply` : taper dans le champ n'appelle rien ; « Appliquer » appelle `set_options` avec l'URL.

    Le nom de commande exact se lit dans `api.ts:12`.
  - `Logs.test.tsx` : `alerts_filter_shows_warn_and_error`, avec des lignes info, warn, error et debug. « Alertes » en montre 2, « Erreurs » 1, « Tout » 4.
- [ ] **Étape 2 : lancer `npm test`.** Attendu : ces tests échouent.
- [ ] **Étape 3 : implémenter les quatre écrans** selon la maquette, écrans 4 à 7, et brancher `update`, `onInstall` et `onChanged` dans App.
- [ ] **Étape 4 : lancer la vérification du bridge**, puis la vérification des interdits : `grep -rnE "italic|uppercase|tracking-wide|racing|tricolore|⚡|⚙|⎋" bridge-rs/app/ui/src --include=*.tsx --include=*.css`. Attendu : aucune ligne.
- [ ] **Étape 5 : commit** `Bridge: login, teams, instant settings and log filter in the new style`.

### Tâche 6 : site, onglets, barre du haut et répartition des vues

**Fichiers :**
- Modifier : `site/src/prefs.ts`, `site/src/dashboard/DashboardShell.tsx`, `site/src/dashboard/Header.tsx`, `site/src/dashboard/ConnectionIndicator.tsx`
- Supprimer : `site/src/dashboard/DriverColumn.tsx`
- Créer : `site/src/views/WallView.tsx` (provisoire : le contenu actuel du haut de `StrategyView`, c'est-à-dire la frise actuelle, les alertes et le prochain arrêt), `site/src/views/StintsView.tsx`, `site/src/views/AnalysisView.tsx`
- Créer : `site/src/strategy/useStintShortcuts.ts`
- Renommer : `LiveView.tsx` en `StandingsView.tsx`, `RaceControlView.tsx` en `ControlView.tsx`. Supprimer `StrategyView.tsx` et `TelemetryView.tsx` une fois leur contenu déplacé.
- Test : `site/src/prefs.test.ts` (créer), `site/src/dashboard/dashboard.test.tsx`, `site/src/pages/app.test.tsx`, `site/src/views/strategy/strategy.test.tsx` (qui rend maintenant `StintsView`)

**Interfaces :**
- Produit : `type TabId = 'wall' | 'stints' | 'standings' | 'analysis' | 'control' | 'map'`, avec `DEFAULT_PREFS.tab = 'wall'`. `Prefs` perd `wideDriverColumn`.
- Produit : `loadPrefs` traduit les anciennes valeurs enregistrées : `strategy` → `wall`, `live` → `standings`, `telemetry` → `analysis`, `race` → `control`, `map` → `map`.
- Produit : les libellés des onglets : Muret, Relais, Classement, Analyse, Direction de course, Carte.
- Produit : `useStintShortcuts(p: { stints: Stint[] | undefined; selected: number | null; edit: (fn: (p: RacePlan) => RacePlan) => void; undo: () => void })`. C'est la logique clavier actuelle de `StrategyView` (↑ ↓ 8 0 2, Ctrl+Z), déplacée telle quelle, garde « on tape dans un champ » comprise.
- Répartition :
  - **StintsView** : `StintTable`, `RaceSettings`, `FuelCalculator`, `DriveTimeCard`, le compteur de pneus, le bouton Annuler et le rappel des raccourcis.
  - **AnalysisView** : `DriverPaceCard`, `SectorsCard`, `TyreDegCard`, `TyreWearCard`, puis tout le contenu de `TelemetryView`.
- **Barre du haut** (56 px, `bg-ink-deep`) : `.tri`, le nom de l'équipe, les onglets, et à droite `ConnectionIndicator`. Sur tout onglet autre que Muret, un résumé en mono 12 px `fg-2` : `{clock(remaining)} · P{position} · arrêt dans {n} tours`, où `n = next.startLap - currentLap`, omis si inconnu.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `prefs.test.ts` : `old_tab_ids_migrate` (`localStorage['fbt.prefs'] = '{"tab":"live"}'`, donc `loadPrefs().tab === 'standings'`) et `unknown_tab_falls_back_to_wall`.
  - `dashboard.test.tsx` et `app.test.tsx` : remplacer `{ name: 'Stratégie' }` par `{ name: 'Muret' }`, et retirer les assertions sur `driver-column`.
- [ ] **Étape 2 : lancer `npm test`.** Attendu : ces tests échouent.
- [ ] **Étape 3 : implémenter** la migration, la nouvelle coque, les vues réparties et le hook de raccourcis.
- [ ] **Étape 4 : lancer la vérification du site.** Attendu : tout passe, y compris `strategy.test.tsx` sur `StintsView`.
- [ ] **Étape 5 : commit** `Site: six tabs (Muret, Relais, Classement, Analyse, Direction de course, Carte); driver column folded into the top bar`.

### Tâche 7 : site, calculs purs du muret

**Fichiers :**
- Créer : `site/src/engine/stopWindow.ts`, `site/src/engine/gapTrend.ts`, `site/src/engine/timeToLine.ts`, `site/src/engine/sky.ts`
- Modifier : `site/src/strategy/plan.ts` (ajouter `boxThisLap`)
- Test : un `*.test.ts` à côté de chaque fichier, et `plan.test.ts`

**Interfaces (produites) :**

```ts
// stopWindow.ts
export function lastPossibleLap(p: { currentLap: number; fuelL: number | null; fuelPerLap: number; veFraction: number | null; vePerLapPct: number }): number | null
export type MarginLevel = 'ok' | 'low' | 'out'
export function fuelMargin(p: { fuelL: number; fuelPerLap: number; lapsToStop: number }): { toStopL: number; marginL: number; marginLaps: number; level: MarginLevel }
// gapTrend.ts
export interface GapSample { lap: number; gap: number }
export function gapTrend(samples: GapSample[]): { perLap: number; contactLaps: number | null } | null
// timeToLine.ts
export function timeToLine(lapDistanceM: number | null, trackLengthM: number | null, speedKmh: number | null): number | null
// sky.ts
export type SkyKind = 'day' | 'dusk' | 'night' | 'dawn'
export function raceStartTod(timeOfDayS: number, elapsedS: number, timeScale: number): number
export function skyBands(p: { startTodS: number; durationS: number; timeScale: number }): { from: number; to: number; kind: SkyKind }[]
export function rainWindows(nodes: ForecastNode[], threshold?: number): { from: number; to: number }[]
// plan.ts
export const boxThisLap: (plan: RacePlan, current: { id: number; startLap: number }, currentLap: number) => RacePlan
```

Règles que les tests fixent :
- **`lastPossibleLap`** : `currentLap + min(floor(fuelL / fuelPerLap), floor(veFraction × 100 / vePerLapPct))`. Le terme énergie est ignoré si `veFraction` est null ou si `vePerLapPct ≤ 0`. Renvoie null si `fuelL` est null ou si `fuelPerLap ≤ 0`.
- **`fuelMargin`** : `toStopL = lapsToStop × fuelPerLap`, `marginL = fuelL − toStopL`, `marginLaps = marginL / fuelPerLap`. Niveau `out` si `marginLaps < 0`, `low` si `< 1`, sinon `ok`.
- **`gapTrend`** : sur les 5 derniers échantillons, null s'il y en a moins de 3. `perLap = (dernier.gap − premier.gap) / (dernier.lap − premier.lap)`. `contactLaps = perLap < −0.05 ? Math.ceil(Number((dernier.gap / −perLap).toFixed(6))) : null`. L'arrondi à 6 décimales évite que 4,2 / 0,3 = 14,000000000000002 donne 15.
- **`timeToLine`** : `(trackLengthM − lapDistanceM) / (speedKmh / 3.6)`. Null si une entrée est null ou si `speedKmh < 10`.
- **`skyBands`** : heures fixes (`// shortcut: fixed Le Mans-like dusk/dawn hours, read sunrise/sunset per track if LMU ever exposes them`). Crépuscule de 21:30 à 22:30, nuit de 22:30 à 05:30, aube de 05:30 à 06:30, jour sinon. Les bandes sont en fraction de la course, couvrent [0, 1] sans trou, et les bandes voisines de même type sont fusionnées. Une seconde de course vaut `timeScale` secondes d'heure en piste.
- **`raceStartTod`** : `((timeOfDayS − elapsedS × timeScale) mod 86400 + 86400) mod 86400`.
- **`rainWindows`** : les nœuds triés par `start_fraction`. Un nœud couvre jusqu'au `start_fraction` du suivant (le dernier va jusqu'à 1). On garde ceux où `rain_chance ≥ threshold` (50 par défaut) et on fusionne ceux qui se touchent.
- **`boxThisLap`** : `setStint(plan, current.id, { laps: currentLap − current.startLap + 1 })`, en gardant les autres réglages de ce relais.

- [ ] **Étape 1 : écrire les tests qui échouent.** Les valeurs clés :
  - `gapTrend([{lap:181,gap:5.4},{lap:182,gap:5.1},{lap:183,gap:4.8},{lap:184,gap:4.5},{lap:185,gap:4.2}])` vaut `{ perLap: -0.3, contactLaps: 14 }` (avec `toBeCloseTo` sur `perLap`), et la même liste réduite à deux éléments donne null.
  - `lastPossibleLap({ currentLap: 181, fuelL: 42.3, fuelPerLap: 4.6, veFraction: 0.61, vePerLapPct: 3.4 })` vaut `190`.
  - `fuelMargin({ fuelL: 42.3, fuelPerLap: 4.6, lapsToStop: 6 })` a `level: 'ok'`, `toStopL` proche de 27.6 et `marginLaps` proche de 3.2. Avec `lapsToStop: 9`, le niveau est `low`. Avec `lapsToStop: 10`, il est `out`.
  - `timeToLine(12000, 13626, 0)` vaut null, et `timeToLine(12000, 13626, 180)` est proche de 32.5.
  - `skyBands({ startTodS: 16*3600, durationS: 86400, timeScale: 1 })` donne les types `['day','dusk','night','dawn','day']`, et la bande `dusk` commence à `5.5/24` (proche).
  - `rainWindows` avec `[{start_fraction:0,rain_chance:10},{start_fraction:0.4,rain_chance:60},{start_fraction:0.45,rain_chance:70},{start_fraction:0.5,rain_chance:20}]` donne `[{ from: 0.4, to: 0.5 }]`.
  - `boxThisLap` sur `{ id: 6, startLap: 169 }` au tour 181 donne `stints['6'].laps === 13`.
- [ ] **Étape 2 : lancer `npx vitest run src/engine src/strategy`.** Attendu : échec, les modules n'existent pas.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer.** Attendu : tout passe.
- [ ] **Étape 5 : commit** `Site: pure calculations for the pit wall (stop window, fuel margin, gap trend, time to line, sky, rain windows, box this lap)`.

### Tâche 8 : site, historique de course en mémoire (neutralisations, écarts)

**Fichiers :**
- Créer : `site/src/live/history.ts`
- Test : `site/src/live/history.test.ts`

**Interfaces :**
- Consomme : `GapSample` (tâche 7), `LiveState`, `LiveStore`.
- Produit :

```ts
export interface RaceHistory { cautions: { from: number; to: number | null }[]; gapsAhead: GapSample[]; gapsBehind: GapSample[]; lastLap: number | null; inCaution: boolean }
export const EMPTY_HISTORY: RaceHistory
export function recordHistory(h: RaceHistory, s: LiveState): RaceHistory
export function useRaceHistory(store: LiveStore): RaceHistory
```

Règles :
- Une neutralisation s'ouvre quand `field.session.game_phase` passe à 6, avec `from = elapsed_s`. Elle se ferme au premier état différent de 6, avec `to = elapsed_s`.
- Les écarts : quand `laps` de notre voiture (`is_player`) augmente, on ajoute `{ lap, gap: gap_next_s }` à `gapsAhead`, et le `gap_next_s` de la voiture classée juste derrière à `gapsBehind`. On garde 10 échantillons au plus. Un écart null n'est pas noté.
- Le hook s'abonne au store et applique `recordHistory` à chaque état. Pas de persistance : un rechargement repart de zéro, comme l'accepte la spec.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `caution_opens_and_closes` : une suite d'états avec `game_phase` 5, 6, 6, 5 et `elapsed_s` 100, 200, 260, 300 donne `cautions === [{ from: 200, to: 300 }]`.
  - `gap_sampled_once_per_lap` : deux états au tour 181 puis un au tour 182 donnent un seul échantillon par tour.
  - `keeps_last_ten_samples`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : relancer.** Attendu : tout passe.
- [ ] **Étape 5 : commit** `Site: in-memory race history (cautions, gaps per lap)`.

### Tâche 9 : site, muret, partie haute (course, prochain arrêt, carburant, écarts)

**Fichiers :**
- Créer : `site/src/views/wall/useWall.ts`, `RaceBlock.tsx`, `NextStop.tsx`, `FuelCard.tsx`, `GapsCard.tsx`
- Modifier : `site/src/views/WallView.tsx`
- Test : `site/src/views/wall/wall.test.tsx`

**Interfaces :**
- Consomme : `strategyInputs`, `calculateStrategy`, `nextStopFuel`, `pitTimeSeconds`, `pitLaneLoss`, `useStrategy`, `useSampled`, et les tâches 7 et 8.
- Produit : `useWall(): WallData | null`. C'est le seul endroit du muret qui appelle les moteurs. `WallData` contient au moins : `state`, `plan`, `edit`, `undo`, `data: StrategyData`, `input: StrategyInput`, `current`, `next: Stint | undefined`, `history: RaceHistory`, `driverColor(user: string): string`. Il renvoie null tant que `strategyInputs` renvoie null, et le muret affiche alors « En attente des données du bridge : le plan se calcule dès qu'une voiture roule ».

Contenu (maquette `muret.html`, numéros 2 à 5) :
- **RaceBlock** : étiquette « Reste · {track} », `clock(remaining)` en mono 44 px, heure en piste (`time_of_day_s` en hh:mm), tour, « Arrivée » (heure locale actuelle plus le temps restant, format `fr-FR` hh:mm), position avec la pastille de classe et « · {n}ᵉ de la classe ».
- **NextStop** : « Tour {next.startLap} · dans {n} tours, vers {hh:mm} ». Dessous, une case par tour du relais en cours, à la couleur du pilote, les cases faites pleines (`role="img"`, `aria-label="{faits} tours faits sur {total}"`). Puis la ligne « Monte · Carburant · Pneus · Arrêt + voie » et, en haut à droite, « dernier tour possible : {lastPossibleLap} ».
- **FuelCard** : jauge sur `fuel_capacity_l` (repli sur `plan.race.tank_l`). Un segment `toStopL` à la couleur du pilote, un segment marge en `pos`, `flag` ou `neg` selon `level`, et le texte « marge {x} tours » de la même couleur.
- **GapsCard** : « Devant : {classe} #{n} » avec l'écart. Une phrase de tendance seulement si `gapTrend` n'est pas null : « On reprend {x} s par tour : contact dans ~{n} tours » ou « On perd {x} s par tour ». La ligne « Derrière : #{n} à {x} s » vient d'un `gapTrend(gapsBehind)` équivalent, avec « stable » quand `|perLap| ≤ 0.05`.

- [ ] **Étape 1 : écrire les tests qui échouent,** dans le style de `strategy.test.tsx` (un store, `demoSnapshot(4500)`, `DashboardContext`) :
  - `next_stop_shows_lap_driver_and_fuel` : `getByText(/^Tour \d+/)`, le nom du pilote suivant, et `/\+\d+(,\d)? L/`.
  - `fuel_margin_has_text_not_only_colour` : `getByText(/marge .* tours/)`.
  - `no_trend_before_three_laps` : aucun texte `/contact dans/` sur un snapshot neuf.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter** `useWall` et les 4 blocs, puis remplacer le haut provisoire de `WallView`.
- [ ] **Étape 4 : lancer la vérification du site.** Attendu : tout passe.
- [ ] **Étape 5 : commit** `Site: pit wall top (race, next stop countdown, fuel margin, gaps)`.

### Tâche 10 : site, appels, relais à venir et fraîcheur des données

**Fichiers :**
- Créer : `site/src/views/wall/Calls.tsx`, `UpcomingStints.tsx`, `StaleBanner.tsx`
- Modifier : `site/src/dashboard/indicator.ts` (ajouter `STALE_MS = 5000` et `isStale`), `site/src/dashboard/ConnectionIndicator.tsx` (texte « {pilote} · données de il y a {x} s »), `site/src/views/WallView.tsx`
- Test : `site/src/views/wall/wall.test.tsx`, `site/src/dashboard/dashboard.test.tsx`

**Interfaces :**
- Produit : `isStale(lastDataAt: number | null, now: number): boolean`, qui vaut `lastDataAt !== null && now - lastDataAt > STALE_MS`.
- Produit : `Calls({ items }: { items: Call[] })` avec `interface Call { at: string; flag: 'yellow' | 'white' | 'rain' | 'red'; title: string; text: string; action?: { label: string; run: () => void } }`. Sources dans `WallView` :
  - limites de piste (`trackLimits`, si `points > 0`) : « Limites de piste, {p} sur {t} » ;
  - `calculateRainCall` en `RAIN_SOON` : « Pluie dans ~{n} tours » ;
  - `tyreShortfall > 0` : « Pneus : il en manque {n} » ;
  - `data.fuelSaving` : « Un arrêt en moins possible » plus le pourcentage d'économie ;
  - `data.pitPrediction` (en course, après le 1er tour) : « Sortie des stands prévue en P{predictedPosition} » plus le trafic. C'est le contenu de l'actuelle `PitExitCard`, qui disparaît du muret.

  `at` est l'heure locale à laquelle l'appel est apparu, gardée dans un `useRef` par titre. Sans appel : une seule ligne « Rien à décider ».
- Produit : `UpcomingStints`, les 4 relais non terminés suivants.
  - Sélection au clic (`aria-selected`) et `useStintShortcuts` (tâche 6).
  - Boutons − / + sur la ligne sélectionnée, avec les `aria-label` « Un tour de moins » et « Un tour de plus », comme dans `StintTable`.
  - Le temps de volant de chaque pilote en barre par rapport à `plan.race.drive_max_s` (pas de barre si 0), depuis `calculateDriveTime`.
  - Pied : « Pneus : {utilisés} sur {disponibles} à l'arrivée si le plan tient ».
- **StaleBanner** : quand `isStale`, un bandeau `neg` « Plus de données de {activeDriver} depuis {x} s. Les valeurs affichées datent de {hh:mm:ss}. » remplace `Calls`, et le conteneur des chiffres du muret prend `opacity-45`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `stale_banner_after_five_seconds` : on avance l'horloge avec `vi.useFakeTimers()`, ou on injecte `now`. Le texte `/Plus de données de/` apparaît après 5,1 s.
  - `no_stale_banner_before_first_data` : un store sans car, field ni env n'affiche pas ce texte, mais affiche « En attente des données du bridge ».
  - `upcoming_plus_edits_plan` : clic sur la première ligne, puis sur « Un tour de plus » : `editStrategy` est appelé une fois.
  - `calm_line_when_no_call`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : lancer la vérification du site.** Attendu : tout passe.
- [ ] **Étape 5 : commit** `Site: calls log, upcoming stints with in-place edit, stale data banner`.

### Tâche 11 : site, frise de la course

**Fichiers :**
- Créer : `site/src/views/wall/RaceStrip.tsx`
- Modifier : `site/src/views/WallView.tsx` (remplace la frise provisoire)
- Test : `site/src/views/wall/strip.test.tsx`

**Interfaces :**
- Consomme : `skyBands`, `raceStartTod`, `rainWindows` (tâche 7), `history.cautions` (tâche 8), `data.stints`, `driverColor`.
- Produit : `RaceStrip({ wall, selected, onSelect }: { wall: WallData; selected: number | null; onSelect: (stintId: number) => void })`.

Rendu (maquette, numéro 6) :
- L'axe va de 0 à `end_s`. Chaque relais est placé en temps : les relais passés selon les tours réels, les futurs selon `lapsCount × activeLapTime`.
- Un bloc par relais (`role="button"`, `aria-label="Relais {id+1} · {pilote}"`) à la couleur du pilote. Les passés à 40 %, le relais en cours avec un contour `fg-1`, le relais sélectionné avec un contour blanc de 2 px. Le nom du pilote est écrit dans le bloc s'il y a la place, sinon son initiale.
- Le ciel en fond : une couleur par type de bande, en dégradé entre bandes voisines, c'est la seule exception de la spec. Étiquettes « coucher hh:mm » et « lever hh:mm ».
- Les neutralisations en `flag` et la pluie en hachures `rain`, au-dessus des blocs. Le trait « maintenant ». Le crochet « dernier tour possible » sous le relais en cours.
- Les heures toutes les 2 h sous l'axe, en mono 12 px `fg-3`. La légende en haut à droite.
- Au survol d'un bloc : une info-bulle avec « Relais {n} · {pilote} », « hh:mm → hh:mm · tours a–b », le carburant et les pneus, et « Pluie probable » si une fenêtre de pluie le croise. Le clic appelle `onSelect`, ce qui partage la sélection avec `UpcomingStints`. `selected` remonte donc dans `WallView`.
- **Sans `end_s`** : l'axe va de 0 à `max_laps` en tours, le ciel est omis et les heures deviennent des numéros de tour tous les 10 % de `max_laps`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `one_block_per_stint_in_driver_colour` : autant de boutons `/^Relais \d+ ·/` que de `data.stints`, avec le `style.backgroundColor` du premier qui vaut la couleur de son pilote.
  - `click_selects_stint` : le clic appelle `onSelect(id)`.
  - `strip_uses_laps_without_end_time` : un snapshot avec `end_s: null` et `max_laps: 300` n'affiche pas `/coucher/` mais affiche un libellé de tour.
  - `rain_window_drawn_from_forecast` : un forecast avec un nœud à `rain_chance` 80 donne un élément `data-testid="rain"`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : lancer la vérification du site**, puis un contrôle visuel sur `/demo` (`npm run dev`) comparé à la maquette.
- [ ] **Étape 5 : commit** `Site: race strip with sky, stints, cautions, rain and stop window`.

### Tâche 12 : site, bandeau de décision

**Fichiers :**
- Créer : `site/src/views/wall/DecisionBanner.tsx`
- Modifier : `site/src/views/WallView.tsx`
- Test : `site/src/views/wall/decision.test.tsx`

**Interfaces :**
- Consomme : `calculateCautionPit` / `cautionInputs`, `calculateRainCall` / `rainInputs`, `timeToLine` (avec `car.lap_distance_m`, `session.track_length_m`, `car.speed_kmh`), `boxThisLap`, `history.cautions`.
- Produit : `DecisionBanner({ wall }: { wall: WallData })`.

Règles (spec §6.2, point 1) :
- **Neutralisation** : affichée quand l'action est `PIT_NOW` ou `STAY_OUT`.
  - Titre « Safety car : on rentre ce tour ? ».
  - Phrase « La ligne est dans ~m:ss. Après, l'occasion est passée. », omise quand `timeToLine` est null.
  - Comparaison « Rentrer ce tour : −{timeGain} s » contre « Garder le tour {next.startLap} : ± 0 s ».
  - Boutons « Rentrer ce tour » (touche `R` ; ne pas réagir si on tape dans un champ, même garde que `useStintShortcuts`) et « Garder le plan ».
  - Fond `flag`, texte `#1d1906`, icône lucide `Flag`.
- **Rentrer ce tour** : `edit((p) => boxThisLap(p, current, currentLap))`, annulable par Ctrl+Z.
- **Garder le plan** : mémorise le `from` de la neutralisation en cours (`history.cautions`). Le bandeau reste masqué tant que cette neutralisation n'est pas close.
- **Pluie** (`BOX_WETS` / `BOX_SLICKS`) : même gabarit, titre « Pluie : pneus pluie ce tour ? » ou « Piste sèche : slicks ce tour ? ». Le bouton principal fait le même `boxThisLap` et met `tyres` à la valeur pluie ou slick du plan si `StintConfig.tyres` l'exprime ; sinon il ne fait que `boxThisLap`. « Garder le plan » masque jusqu'à ce que l'action change.
- Deux décisions à la fois : elles s'empilent, la neutralisation au-dessus.

- [ ] **Étape 1 : écrire les tests qui échouent.** Le snapshot de la démo est forcé en neutralisation (`yellow_flag_state: 4`, `game_phase: 6`).
  - `banner_asks_and_boxes_this_lap` : clic sur « Rentrer ce tour », et le dernier plan envoyé a `stints[current.id].laps === currentLap - startLap + 1`.
  - `r_key_boxes_this_lap`.
  - `keep_plan_hides_until_caution_ends` : clic sur « Garder le plan », le bandeau disparaît. On applique un état en `game_phase: 5`, puis de nouveau en 6 : il réapparaît.
  - `banner_without_timer_when_stopped` : `speed_kmh: 0`, le titre est présent mais pas `/La ligne est dans/`.
- [ ] **Étape 2 : lancer.** Attendu : échec.
- [ ] **Étape 3 : implémenter.**
- [ ] **Étape 4 : lancer la vérification du site.** Attendu : tout passe.
- [ ] **Étape 5 : commit** `Site: caution and rain decisions as a banner with one-key "box this lap"`.

### Tâche 13 : site, autres onglets et pages dans le système

**Fichiers :**
- Modifier : `site/src/views/StintsView.tsx`, `StandingsView.tsx`, `AnalysisView.tsx`, `ControlView.tsx`, `MapView.tsx`, `site/src/views/strategy/*.tsx`, `site/src/views/racectrl/*`, `site/src/views/map/*`, `site/src/pages/Home.tsx`, `Teams.tsx`, `TeamAdmin.tsx`, `Demo.tsx`, `site/src/components` s'il en existe
- Test : les tests existants de ces vues et pages

Règles :
- **Classement** : pastilles de classe aux nouvelles couleurs, notre ligne en fond `fbt` à 12 % avec un filet gauche de 2 px, code des temps `best` / `pos` / `flag`, en-têtes en 12 px `fg-3` sans majuscules.
- **Accueil** : le schéma de la connexion du bridge (maquette, écran 4) en colonne de droite, et à gauche le titre « Stratégie de course » en 28 px `font-medium` avec le texte actuel et le bouton « Lancer la démo ». On retire le logo en `<img>` si c'est un dégradé, et on garde `.tri`.
- **Équipes et Membres** : lignes de 52 px avec un filet, le rôle dessous, un chevron lucide. Les boutons d'action gardent leurs libellés exacts (`Créer`, `Rejoindre`, `Nommer chef : …`, `Supprimer l'équipe`, `Supprimer définitivement`), parce que les tests les cherchent.
- **Analyse, Direction de course, Carte** : on change le style, pas le contenu. Les couleurs de température et d'usure des pneus de `TelemetryView` passent aux tokens : `rain` pour froid, `pos` pour bon, `flag` pour usé, `neg` pour chaud ou critique.

- [ ] **Étape 1 : appliquer le système** vue par vue et page par page.
- [ ] **Étape 2 : lancer la vérification du site,** puis la vérification des interdits : `grep -rnE "italic|uppercase|tracking-wide|fbt-panel|fbt-band|bg-gradient|from-(blue|red|sky)" site/src --include=*.tsx --include=*.css`. Attendu : aucune ligne.
- [ ] **Étape 3 : contrôle visuel** de l'accueil, de `/demo` sur chaque onglet, des équipes et des membres.
- [ ] **Étape 4 : commit** `Site: standings, analysis, race control, map and account pages in the new style`.
