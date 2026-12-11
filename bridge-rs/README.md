# FBT Bridge (Rust + Tauri)

Bridge between Le Mans Ultimate and the FBT team server. Design: `../docs/superpowers/specs/2026-12-11-bridge-rust-tauri-design.md`.

## Tools (Windows)

- Rust: `winget install Rustlang.Rustup`, then `rustup default stable-x86_64-pc-windows-msvc`
- LLVM (libclang for bindgen): `winget install LLVM.LLVM`, then set `LIBCLANG_PATH=C:\Program Files\LLVM\bin` if bindgen cannot find it
- Visual Studio Build Tools with the C++ workload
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
- `cargo run -p lmu-reader --example capture -- captures/reel.fbtcap 120` — record 2 min of the real game (git-ignored)
- `cargo test -p fbt-bridge --test engine_replay -- --ignored replay_real_capture` — replay that capture through the engine

## Release

Updates are signed. The private key lives outside the repo, in `%USERPROFILE%\.fbt-bridge\updater.key`
(public key: `app/src-tauri/tauri.conf.json`, `plugins.updater.pubkey`). Back the key up: without it,
installed bridges can no longer be updated. To make a new one: `cd app && npx tauri signer generate -w %USERPROFILE%\.fbt-bridge\updater.key`,
then replace `pubkey` (already installed bridges will refuse updates signed with the new key).

1. Bump `version` in `app/src-tauri/tauri.conf.json` and in the workspace `Cargo.toml`.
2. Build (Git Bash):
   ```
   cd app
   TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.fbt-bridge/updater.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build
   ```
   Output: `target/release/bundle/nsis/FBT Bridge_<version>_x64-setup.exe` and its `.sig`.
3. Write `latest.json`:
   ```json
   {
     "version": "<version>",
     "notes": "…",
     "pub_date": "2026-12-11T00:00:00Z",
     "platforms": {
       "windows-x86_64": {
         "signature": "<contents of the .sig file>",
         "url": "https://github.com/AApoLLoo/LMU_Tel_Renewed/releases/download/v<version>/FBT.Bridge_<version>_x64-setup.exe"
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
| CPU of `fbt-bridge.exe` < 1 % over 5 min driving | to do in game |
| Quit LMU while driving → « Jeu non lancé » in < 5 s, no crash | to do in game |
