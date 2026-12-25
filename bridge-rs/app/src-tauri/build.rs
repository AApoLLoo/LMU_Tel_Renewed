fn main() {
    // The site the app carries: built by `tauri build`, and not needed to compile nor to test.
    std::fs::create_dir_all("../../../site/dist-app").expect("site folder");
    tauri_build::build()
}
