use std::{env, path::PathBuf};

const DEFAULT_SDK_DIR: &str =
    r"C:\Program Files (x86)\Steam\steamapps\common\Le Mans Ultimate\Support\SharedMemoryInterface";

fn main() {
    println!("cargo:rerun-if-env-changed=LMU_SDK_DIR");
    println!("cargo:rerun-if-changed=wrapper.hpp");
    let sdk = env::var("LMU_SDK_DIR").unwrap_or_else(|_| DEFAULT_SDK_DIR.to_string());
    let header = PathBuf::from(&sdk).join("SharedMemoryInterface.hpp");
    if !header.exists() {
        panic!(
            "LMU header not found at {}. Install Le Mans Ultimate or set LMU_SDK_DIR to its Support\\SharedMemoryInterface folder.",
            header.display()
        );
    }
    println!("cargo:rerun-if-changed={}", header.display());

    // The header's license forbids redistribution: bindings are generated into OUT_DIR, never committed.
    let bindings = bindgen::Builder::default()
        .header("wrapper.hpp")
        .clang_args(["-x", "c++", "-std=c++17", &format!("-I{sdk}")])
        .allowlist_type("SharedMemoryObjectOut")
        .allowlist_type("SharedMemoryLayout")
        .allowlist_var("SharedMemoryEvent_.*")
        .allowlist_var("LMU_SHARED_MEMORY_.*")
        .blocklist_type("SharedMemoryLock")
        .blocklist_type("SharedMemoryUpdateWaiter")
        .derive_default(true)
        .layout_tests(true)
        .generate_comments(false)
        .generate()
        .expect("bindgen failed on the LMU header");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("bindings.rs");
    bindings.write_to_file(out).expect("cannot write bindings");
}
