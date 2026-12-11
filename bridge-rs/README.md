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
