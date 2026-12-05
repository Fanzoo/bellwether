//! `bin\bellwether-brain.exe` (Windows): the brain, as `Bellwether.exe serve` is, in a
//! program with no window and no console. The brain's start-at-login entry runs it
//! (`"…\bin\bellwether-brain.exe" serve`, winstart.rs), and so does the strip when it
//! starts a brain in an install, so Task Manager names it "Bellwether brain". It takes
//! `serve`'s arguments, with or without the word `serve` first.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The Windows test folder's build, started at login (W6).
    bellwether_shell_lib::winstart::adopt_test_folder();
    let args: Vec<String> = std::env::args().collect();
    let tail = if args.get(1).map(String::as_str) == Some("serve") { &args[2..] } else { &args[1..] };
    std::process::exit(bellwether_shell_lib::cli::refused_without_home("serve").unwrap_or_else(|| bellwether_brain::cli::run("serve", tail)));
}
