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

    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        static_c_runtime();
    }
}

/// Link the C runtime statically, as tauri-build does for Bellwether.exe. This is needed,
/// not just tidy: tauri-build (in the shell package this one depends on) puts an empty
/// msvcrt.lib on the link search path of everything that depends on it, so without these
/// flags this exe links with no C runtime at all (LNK2001: memmove, strlen, ...).
fn static_c_runtime() {
    for lib in [
        "libvcruntimed.lib",
        "vcruntime.lib",
        "vcruntimed.lib",
        "libcmtd.lib",
        "msvcrt.lib",
        "msvcrtd.lib",
        "libucrt.lib",
        "libucrtd.lib",
    ] {
        println!("cargo:rustc-link-arg=/NODEFAULTLIB:{lib}");
    }
    for lib in ["libcmt.lib", "libvcruntime.lib", "ucrt.lib"] {
        println!("cargo:rustc-link-arg=/DEFAULTLIB:{lib}");
    }
}
