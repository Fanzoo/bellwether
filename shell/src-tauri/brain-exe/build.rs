//! The Windows version resource: "Bellwether brain" is what Task Manager shows for the
//! brain's start-at-login entry (FileDescription). Nothing on other OSes.
fn main() {
    println!("cargo:rerun-if-changed=../icons/icon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let mut res = tauri_winres::WindowsResource::new();
    res.set("FileDescription", "Bellwether brain");
    res.set("ProductName", "Bellwether");
    res.set("OriginalFilename", "bellwether-brain.exe");
    res.set_icon("../icons/icon.ico");
    res.compile().expect("the brain exe's Windows resource");
}
