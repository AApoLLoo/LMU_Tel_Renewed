# NMFS (Rust + Tauri)

Bridge between Le Mans Ultimate and the NMFS team server, in one desktop window with the team site.
Designs: `../docs/superpowers/specs/2026-12-11-bridge-rust-tauri-design.md`, `../docs/superpowers/specs/2026-12-24-appli-bureau-design.md`, `../docs/superpowers/specs/2026-12-24-appli-course-design.md` (look).

## Tools (Windows)

- Rust: `winget install Rustlang.Rustup`, then `rustup default stable-x86_64-pc-windows-msvc`
- LLVM (libclang for bindgen): `winget install LLVM.LLVM`, then set `LIBCLANG_PATH=C:\Program Files\LLVM\bin` if bindgen cannot find it
- Visual Studio Build Tools: the C++ compiler and a Windows SDK (`Microsoft.VisualStudio.Component.VC.Tools.x86.x64`, `Microsoft.VisualStudio.Component.Windows11SDK.26100`). Run cargo from PowerShell: in Git Bash, `link` is not the Microsoft linker
- Node.js (for the UI)
- Le Mans Ultimate installed: the build reads its shared memory header

## LMU header

The build generates Rust structs from `SharedMemoryInterface.hpp`, read from `LMU_SDK_DIR`
(default: `C:\Program Files (x86)\Steam\steamapps\common\Le Mans Ultimate\Support\SharedMemoryInterface`).
The header's license forbids redistribution: never commit it or the generated bindings.

## Commands

- `cargo test` — all Rust tests
- `cd app && npm test` — UI tests
- `cd app && npm run tauri dev` — run the app with hot reload
- `cargo run -p lmu-reader --example capture -- captures/reel.nmfscap 120` — record 2 min of the real game (git-ignored)
- `cargo test -p nmfs-bridge --test engine_replay -- --ignored replay_real_capture` — replay that capture through the engine

## Modes

Réglages → Mode:

- **Seul** (default): the app runs `nmfs-server` itself, on `127.0.0.1` only (port 47800, or any free one), serves the site from it and signs in with a local account. Data: `%APPDATA%\NMFS\solo\nmfs.db`. No Internet needed.
- **Course en équipe**: one driver's PC hosts the race, up to 15 others join it with the code of the « Équipe » tab
  (direct links, iroh, encrypted). Everybody drives, sees and edits the same race. Every PC keeps a full
  copy of the race and the PCs vote (Raft, `server/src/replica/`). With three PCs or more, another one hosts within about
  ten seconds when the host stops, with the same code. With two, the other one waits for it, or its driver presses
  « Repartir de ma copie ». After the race, each PC can still read its copy. All PCs need the same version of the app. Data:
  `%APPDATA%\NMFS\equipe\nmfs.db` and `journal.db`; replaced copies are kept in `equipe\copies`. Design: `docs/superpowers/specs/2026-12-25-trois-modes-design.md`.
- **Serveur en ligne**: the app sends to `server_url` and shows the site from `site_url` (Réglages → Avancé), with the user's account.

In **Seul** and **Course en équipe**, the « Paddock » page of the dashboard links the PCs of up to 24 people directly (iroh,
encrypted, no telemetry through a server). Each team, or driver alone, has a garage there: closed, discreet (what the game's
standings show everyone) or open (the dashboard, read only, from the last session on). A driver alone may also offer setup files.
Data: `%APPDATA%\NMFS\paddock.json`; the secret of the code is in Windows' credentials. Design:
`docs/superpowers/specs/2026-12-25-paddock-design.md`.

Laps waiting to be sent stay in their own mode (`laps\solo`, `laps\online`, `laps\equipe*`).

In a debug build the site comes from `site/dist-app`: run `npm run build:app` in `site/` first.

## An online server on this PC

Each command below keeps running in its own PowerShell window.

1. The server, from `bridge-rs/`. Keep the same `JWT_SECRET` from one start to the next, or everyone is signed out:
   ```powershell
   $env:NMFS_DB="$env:TEMP\nmfs-dev.db"; $env:JWT_SECRET="<32 characters or more>"; $env:SITE_ORIGIN="http://127.0.0.1:4173"
   cargo run -p nmfs-server
   ```
2. The site, from `site/`: `npm run build`, then `npx vite preview --host 127.0.0.1 --port 4173 --strictPort`.
3. The app, from `bridge-rs/app/`: `npm run tauri dev`, or the installed one, in « Serveur en ligne » mode.

The site must be opened at `SITE_ORIGIN` exactly: the server refuses `http://localhost:4173`.

## Old name

The app was called FBT Bridge until 2026-12-25. The installer removes that one (`app/src-tauri/installer.nsh`), and NMFS takes over
its folder in `%APPDATA%`, its databases and its keys when it first starts (`app/src-tauri/src/old_name.rs`).

## Release

Updates are signed. The private key lives outside the repo, in `%USERPROFILE%\.fbt-bridge\updater.key`
(public key: `app/src-tauri/tauri.conf.json`, `plugins.updater.pubkey`). Back the key up: without it,
installed bridges can no longer be updated. To make a new one: `cd app && npx tauri signer generate -w %USERPROFILE%\.fbt-bridge\updater.key`,
then replace `pubkey` (already installed bridges will refuse updates signed with the new key).

The build also makes the site the app carries: run `npm ci` in `site/` once.

1. Bump `version` in `app/src-tauri/tauri.conf.json` and in the workspace `Cargo.toml`.
2. Build (Git Bash):
   ```
   cd app
   TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.fbt-bridge/updater.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build
   ```
   Output: `target/release/bundle/nsis/NMFS_<version>_x64-setup.exe` and its `.sig`.
3. Write `latest.json`:
   ```json
   {
     "version": "<version>",
     "notes": "…",
     "pub_date": "2026-12-11T00:00:00Z",
     "platforms": {
       "windows-x86_64": {
         "signature": "<contents of the .sig file>",
         "url": "https://github.com/AApoLLoo/LMU_Tel_Renewed/releases/download/v<version>/NMFS_<version>_x64-setup.exe"
       }
     }
   }
   ```
4. Create the GitHub release `v<version>` and attach the setup exe and `latest.json`
   (GitHub turns spaces in file names into dots: check the `url` against the uploaded asset).

The bridge checks `releases/latest/download/latest.json` at startup, shows a banner, and installs only when
the user clicks « Installer » and is not in the car (driving or in the pits).

## Validation

| Check | Result |
|---|---|
| `cargo test`, `npm test` | pass |
| Release exe size (≤ 15 MB) | 13.6 MB, installer 3.3 MiB |
| App starts, login screen, tray, single instance | login screen checked; tray and second instance to check by hand |
| Capture replayed (`replay_real_capture`) | to do in game |
| Race screen matches the game (position, fuel, last lap) | to do in game |
| CPU of `nmfs-bridge.exe` < 1 % over 5 min driving | to do in game |
| Quit LMU while driving → « Jeu non lancé » in < 5 s, no crash | to do in game |
