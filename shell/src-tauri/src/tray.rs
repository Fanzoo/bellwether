//! The menu-bar icon: Quiet (alerts only), Hide everything (for screen sharing), Show
//! labels, Pet, Set up Bellwether… (the app only), Quit. On Windows, the same menu on the
//! notification-area icon.
//! Everything here runs in Rust; the webview gains no command or permission.
//!
//! - "Quiet (alerts only)" (id `mute`) is the brain's do-not-disturb (POST /control), the
//!   same as `bellwether mute`, so it is kept in data/state.json and the two always agree.
//!   The strip stops animating, but a sheep that needs you still shows, faded, under its "!".
//! - "Hide everything (for screen sharing)" (id `hide`) hides the whole strip, "!"
//!   included; it and Show labels are the shell's own, kept in data/shell-state.json.
//! - "Pet" (id `pet`) is a submenu of the pets the setup window lists, a check mark on the
//!   one the strip draws (item ids `pet:<name>`). Choosing one is the setup window's "Use
//!   this pet" (onboarding.rs `switch_pet`). Greyed out where config.json can't be changed
//!   here (a development build, BELLWETHER_CONFIG).
//! - "Set up Bellwether…" (id `setup`, Bellwether.app only) opens the onboarding window
//!   (plan D6, milestone 7).
//! - "Check for Updates…" (id `updates`, only in a build that updates itself: updater.rs)
//!   checks now and says what it found (plan D7, milestone 9).
//! - Autostart is not here: `bellwether autostart` stays the one way to set it up, and
//!   nothing here writes LaunchAgents (plan D5).
//! - Notices (plan D5, milestone 6), above the switches, found once at start: legacy
//!   LaunchAgents still installed (one line naming them; information only), and a login
//!   item waiting for approval (a line that opens System Settings' Login Items pane); and,
//!   added later by the brain thread, a brain agent the app couldn't restart onto its own
//!   version (`late_notice`, deviation 135; information only).

use std::sync::{Arc, Mutex};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

use crate::brain::{self, Brain};
use crate::log::log;
use crate::privacy::{self, Kept};

/// The tray switches the shell keeps, shared with the privacy thread.
pub struct Switches {
    pub kept: Mutex<Kept>,
    pub data_dir: std::path::PathBuf,
    pub port: u16,
    pub token: Option<String>,
}

pub struct TrayItems {
    pub menu: Menu<Wry>,
    /// Whether the menu has notices (and so the separator under them).
    pub has_notices: Mutex<bool>,
    pub mute: CheckMenuItem<Wry>,
    pub hide: CheckMenuItem<Wry>,
    pub labels: CheckMenuItem<Wry>,
    pub pet: Submenu<Wry>,
    /// The Pet submenu's items, by pet name.
    pub pets: Mutex<Vec<(String, CheckMenuItem<Wry>)>>,
}

/// What the Pet submenu shows: (name, label) for each pet that can be chosen, and the one
/// the strip draws. Pets the strip can't load are left out. The sheep, the default, comes
/// first; the rest are in alphabetical order of their labels, without case.
pub fn pet_choices(pets: &serde_json::Value) -> (Vec<(String, String)>, String) {
    let list = pets["list"].as_array().map(Vec::as_slice).unwrap_or_default();
    let mut choices: Vec<(String, String)> = list
        .iter()
        .filter(|p| p.get("problem").is_none())
        .filter_map(|p| {
            let name = p["name"].as_str()?;
            // As the setup window words it: the pet's title, then the name the CLI takes.
            let label = match p["title"].as_str().filter(|t| !t.is_empty()) {
                Some(t) => format!("{t} ({name})"),
                None => name.to_string(),
            };
            // A menu reads "&" as a keyboard mnemonic; doubled, it is shown.
            Some((name.to_string(), label.replace('&', "&&")))
        })
        .collect();
    choices.sort_by_cached_key(|(name, label)| (name != bellwether_brain::pets::DEFAULT_PET, label.to_lowercase()));
    (choices, pets["current"].as_str().unwrap_or_default().to_string())
}

/// Fills the Pet submenu from what the setup window would list now (a pet imported since
/// is there), or greys it out where the pet can't be changed. Called when the tray is
/// built and when config.json or the imported pets change.
pub fn refresh_pets(app: &AppHandle<Wry>) {
    let Some(items) = app.try_state::<TrayItems>() else { return };
    let onboarding = app.state::<crate::onboarding::Onboarding>();
    let editable = onboarding.pet_files().is_some();
    let config = app.state::<crate::Shared>().config.read().unwrap().clone();
    let (choices, current) = if editable { pet_choices(&onboarding.pets(&config)) } else { Default::default() };
    let filled = (|| -> tauri::Result<()> {
        let mut pets = items.pets.lock().unwrap();
        for (_, item) in pets.drain(..) {
            items.pet.remove(&item)?;
        }
        for (name, label) in &choices {
            let item = CheckMenuItem::with_id(app, format!("pet:{name}"), label, true, *name == current, None::<&str>)?;
            items.pet.append(&item)?;
            pets.push((name.clone(), item));
        }
        items.pet.set_enabled(!choices.is_empty())
    })();
    match filled {
        Ok(()) => log(&format!("tray: Pet menu: {} pet(s), {current:?} checked", choices.len())),
        Err(e) => log(&format!("warning: the tray's Pet menu not filled ({e}); `bellwether pets use <name>` still works")),
    }
}

/// The check mark on the pet the strip draws, and on no other (a click toggles its own).
fn check_pet(app: &AppHandle<Wry>) {
    let Some(items) = app.try_state::<TrayItems>() else { return };
    let current = crate::onboarding::pet_of(&app.state::<crate::Shared>().config.read().unwrap()).to_string();
    for (name, item) in items.pets.lock().unwrap().iter() {
        let _ = item.set_checked(*name == current);
    }
}

/// One line at the top of the tray menu.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notice {
    pub text: String,
    /// Clicking it opens System Settings' Login Items pane; otherwise it is greyed out
    /// (information only).
    pub opens_login_items: bool,
}

/// The tray's notices: one line naming the legacy agents, if any; one line per login item
/// waiting for approval.
pub fn notices(legacy: &[bellwether_brain::legacy::Agent], waiting: &[crate::login_items::Service]) -> Vec<Notice> {
    let mut out = Vec::new();
    if !legacy.is_empty() {
        out.push(Notice {
            text: format!("Legacy agents: {} (see bellwether doctor)", legacy.iter().map(|a| a.short()).collect::<Vec<_>>().join(", ")),
            opens_login_items: false,
        });
    }
    for s in waiting {
        // Windows: the Run value turned off in Task Manager (WD6); the item opens Settings > Apps > Startup.
        let text = if cfg!(windows) { format!("Turn the {} on in Startup apps…", s.name()) } else { format!("Approve the {} in Login Items…", s.name()) };
        out.push(Notice { text, opens_login_items: true });
    }
    out
}

/// What the app finds at start (app layout only): legacy agents (launchd asked only when
/// HOME is the real home) and login items waiting for approval. Read only.
pub fn startup_notices() -> Vec<Notice> {
    use crate::login_items::{self, Service, Status};
    let home = bellwether_core::paths::user_home().unwrap_or_default();
    let legacy = bellwether_brain::legacy::scan_here(&home);
    if legacy.is_empty() {
        log("legacy agents: none");
    } else {
        log(&format!("warning: legacy agents: {}; two brains on one port fight over it (`bellwether doctor` says more)", bellwether_brain::legacy::summary(&legacy)));
    }
    let waiting: Vec<Service> = if crate::identity::session() == crate::identity::Session::Current {
        [Service::Brain, Service::MainApp].into_iter().filter(|s| login_items::status(*s) == Status::RequiresApproval).collect()
    } else {
        Vec::new()
    };
    notices(&legacy, &waiting)
}

/// Notices found after the tray was built, or before it exists (the brain thread's version
/// check, deviation 135). Held while the tray is built, so none is lost in between.
static LATE: Mutex<Vec<String>> = Mutex::new(Vec::new());
static LATE_IDS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Adds an information-only line at the top of the menu, now or when the tray is built.
pub fn late_notice(app: &AppHandle<Wry>, text: String) {
    let mut late = LATE.lock().unwrap();
    let Some(items) = app.try_state::<TrayItems>() else {
        late.push(text);
        return;
    };
    let mut has = items.has_notices.lock().unwrap();
    let added = (|| -> tauri::Result<()> {
        if !*has {
            items.menu.prepend(&PredefinedMenuItem::separator(app)?)?;
        }
        items.menu.prepend(&MenuItem::with_id(app, format!("late-{}", LATE_IDS.fetch_add(1, std::sync::atomic::Ordering::SeqCst)), &text, false, None::<&str>)?)?;
        Ok(())
    })();
    match added {
        Ok(()) => {
            *has = true;
            log(&format!("tray: notice: {text}"));
        }
        Err(e) => log(&format!("warning: tray notice not shown ({e}): {text}")),
    }
}

/// The menu's switch labels, in order (ids `mute`, `hide`, `labels`). "Quiet" keeps a
/// waiting sheep's "!"; "Hide everything" hides the whole strip, "!" included.
pub const QUIET: &str = "Quiet (alerts only)";
pub const HIDE: &str = "Hide everything (for screen sharing)";
pub const PET: &str = "Pet";
pub const SETUP: &str = "Set up Bellwether…";
pub const UPDATES: &str = "Check for Updates…";

/// The menu, top to bottom, as words (the log line and its test).
pub fn menu_words(notices: usize, setup: bool, updates: bool) -> String {
    format!(
        "{}{QUIET}, {HIDE}, Show labels, {PET}, {}{}Quit",
        if notices == 0 { String::new() } else { format!("{notices} notice(s), ") },
        if setup { format!("{SETUP}, ") } else { String::new() },
        if updates { format!("{UPDATES}, ") } else { String::new() }
    )
}

/// `setup`: the "Set up Bellwether…" item, which opens the onboarding window (the app
/// layout only; plan D6). `updates`: "Check for Updates…" (a build that updates itself).
pub fn build(app: &AppHandle<Wry>, kept: Kept, muted: bool, notices: &[Notice], setup: bool, updates: bool) -> tauri::Result<()> {
    let mut late = LATE.lock().unwrap();
    let mut notices = notices.to_vec();
    notices.extend(late.drain(..).map(|text| Notice { text, opens_login_items: false }));
    let notices = &notices[..];
    let mute = CheckMenuItem::with_id(app, "mute", QUIET, true, muted, None::<&str>)?;
    let hide = CheckMenuItem::with_id(app, "hide", HIDE, true, kept.hidden, None::<&str>)?;
    let labels = CheckMenuItem::with_id(app, "labels", "Show labels", true, kept.show_labels, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Bellwether", true, None::<&str>)?;
    // Empty and greyed until refresh_pets fills it, below.
    let pet = Submenu::with_id(app, "pet", PET, false)?;
    let menu = Menu::with_items(app, &[&mute, &hide, &labels, &PredefinedMenuItem::separator(app)?, &pet])?;
    if setup {
        menu.append(&MenuItem::with_id(app, "setup", SETUP, true, None::<&str>)?)?;
    }
    if updates {
        menu.append(&MenuItem::with_id(app, "updates", UPDATES, true, None::<&str>)?)?;
    }
    menu.append(&quit)?;
    if !notices.is_empty() {
        menu.prepend(&PredefinedMenuItem::separator(app)?)?;
        for (i, n) in notices.iter().enumerate().rev() {
            let id = if n.opens_login_items { "login-items".to_string() } else { format!("notice-{i}") };
            menu.prepend(&MenuItem::with_id(app, id, &n.text, n.opens_login_items, None::<&str>)?)?;
            log(&format!("tray: notice: {}", n.text));
        }
    }
    TrayIconBuilder::with_id("bellwether")
        .icon(icon())
        .icon_as_template(true)
        .tooltip("Bellwether")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .build(app)?;
    app.manage(TrayItems { menu: menu.clone(), has_notices: Mutex::new(!notices.is_empty()), mute, hide, labels, pet, pets: Mutex::new(Vec::new()) });
    drop(late);
    refresh_pets(app);
    log(&format!("tray: {}", menu_words(notices.len(), setup, updates)));
    Ok(())
}

fn on_menu(app: &AppHandle<Wry>, id: &str) {
    let _doing = crate::watchdog::doing(format!("the tray's {id:?}"));
    let switches = app.state::<Switches>();
    let brain = app.state::<Arc<Brain>>().inner().clone();
    match id {
        "mute" => {
            let action = if brain.muted() { "unmute" } else { "mute" };
            let (port, token) = (switches.port, switches.token.clone());
            std::thread::spawn(move || match brain::control(port, token.as_deref(), action) {
                Ok(()) => log(&format!("tray: {action}")),
                Err(e) => log(&format!("warning: tray {action} failed: {e} (is the brain running?)")),
            });
        }
        "hide" | "labels" => {
            let kept = {
                let mut k = switches.kept.lock().unwrap();
                if id == "hide" {
                    k.hidden = !k.hidden;
                } else {
                    k.show_labels = !k.show_labels;
                }
                *k
            };
            if let Err(e) = privacy::save_kept(&switches.data_dir, kept) {
                log(&format!("warning: could not save {}: {e}", privacy::kept_path(&switches.data_dir).display()));
            }
            log(&format!("tray: hide {} labels {}", kept.hidden, kept.show_labels));
            brain.update_view(|v| v.show_labels = kept.show_labels);
            sync(app, brain.muted(), kept);
        }
        id if id.starts_with("pet:") => {
            let name = id["pet:".len()..].to_string();
            log(&format!("tray: pet {name}"));
            let app = app.clone();
            // Off the main thread: it reads and writes files.
            std::thread::spawn(move || {
                let drawn = crate::onboarding::pet_of(&app.state::<crate::Shared>().config.read().unwrap()) == name;
                if !drawn {
                    if let Err(e) = crate::onboarding::switch_pet(&app, &name) {
                        log(&format!("warning: tray pet {name} failed: {e}"));
                    }
                }
                check_pet(&app);
            });
        }
        "setup" => {
            log("tray: Set up Bellwether…");
            crate::onboarding::open(app);
        }
        "updates" => {
            log("tray: Check for Updates…");
            crate::updater::check_in_background(app, crate::updater::Trigger::Tray);
        }
        "login-items" => {
            log("tray: opening System Settings > General > Login Items");
            crate::login_items::open_settings();
        }
        "quit" => {
            log("tray: quit");
            app.exit(0);
        }
        _ => {}
    }
}

/// Keeps the check marks in step with the state (the CLI can mute too).
pub fn sync(app: &AppHandle<Wry>, muted: bool, kept: Kept) {
    if let Some(items) = app.try_state::<TrayItems>() {
        let _ = items.mute.set_checked(muted);
        let _ = items.hide.set_checked(kept.hidden);
        let _ = items.labels.set_checked(kept.show_labels);
    }
}

/// A small sheep for the menu bar, drawn here (template image: black on transparent,
/// so macOS tints it for light and dark menu bars). No icon file to ship.
fn icon() -> Image<'static> {
    const N: usize = 32;
    let mut rgba = vec![0u8; N * N * 4];
    let mut dot = |x: f64, y: f64, r: f64| {
        for py in 0..N {
            for px in 0..N {
                let (dx, dy) = (px as f64 + 0.5 - x, py as f64 + 0.5 - y);
                if dx * dx + dy * dy <= r * r {
                    rgba[(py * N + px) * 4 + 3] = 255;
                }
            }
        }
    };
    // Fleece: overlapping puffs; then the head and four legs.
    for (x, y, r) in [(10.0, 14.0, 6.0), (16.0, 11.0, 6.5), (22.0, 14.0, 6.0), (13.0, 18.0, 6.0), (19.0, 18.0, 6.0)] {
        dot(x, y, r);
    }
    dot(27.0, 12.0, 3.5);
    for x in [10.0, 13.0, 19.0, 22.0] {
        for y in 22..28 {
            dot(x, y as f64, 1.2);
        }
    }
    // macOS draws it as a template (any colour it likes, from the alpha). Windows shows the
    // pixels as they are, and a black sheep vanishes on a dark taskbar: there it is white
    // with a dark outline, which reads on a dark or a light taskbar.
    if !cfg!(target_os = "macos") {
        outline_white(&mut rgba, N);
    }
    Image::new_owned(rgba, N as u32, N as u32)
}

/// Fills the shape (its alpha) white and rings it with a one-pixel dark outline.
fn outline_white(rgba: &mut [u8], n: usize) {
    let solid: Vec<bool> = (0..n * n).map(|i| rgba[i * 4 + 3] != 0).collect();
    for py in 0..n {
        for px in 0..n {
            let i = py * n + px;
            let rgb = if solid[i] {
                [0xff, 0xff, 0xff]
            } else {
                let near = (-1i32..=1).any(|dy| (-1i32..=1).any(|dx| {
                    let (x, y) = (px as i32 + dx, py as i32 + dy);
                    x >= 0 && y >= 0 && (x as usize) < n && (y as usize) < n && solid[y as usize * n + x as usize]
                }));
                if !near {
                    continue;
                }
                [0x20, 0x20, 0x20]
            };
            rgba[i * 4..i * 4 + 4].copy_from_slice(&[rgb[0], rgb[1], rgb[2], 0xff]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bellwether_brain::legacy::{Agent, Loaded};
    use crate::login_items::Service;

    #[test]
    fn the_windows_tray_sheep_is_white_with_a_dark_outline() {
        let n = 32;
        let mut rgba = vec![0u8; n * n * 4];
        for (x, y) in [(10, 10), (11, 10), (10, 11), (11, 11)] {
            rgba[(y * n + x) * 4 + 3] = 255;
        }
        outline_white(&mut rgba, n);
        let px = |x: usize, y: usize| &rgba[(y * n + x) * 4..(y * n + x) * 4 + 4];
        assert_eq!(px(10, 10), [0xff, 0xff, 0xff, 0xff], "the shape is white");
        assert_eq!(px(9, 10), [0x20, 0x20, 0x20, 0xff], "the ring is dark");
        assert_eq!(px(12, 12), [0x20, 0x20, 0x20, 0xff], "diagonals too");
        assert_eq!(px(13, 10)[3], 0, "beyond the ring stays transparent");
    }

    #[test]
    fn the_tray_names_legacy_agents_and_offers_the_login_items_pane() {
        assert!(notices(&[], &[]).is_empty(), "nothing to say: no extra lines");
        let legacy = [
            Agent { label: "local.bellwether.brain", plist: Some("/u/agents/local.bellwether.brain.plist".into()), loaded: Loaded::Running(25449) },
            Agent { label: "local.pasture.shell", plist: Some("/u/agents/local.pasture.shell.plist".into()), loaded: Loaded::No },
        ];
        let n = notices(&legacy, &[Service::Brain]);
        assert_eq!(n.len(), 2);
        assert_eq!(n[0].text, "Legacy agents: local.bellwether.brain (running), local.pasture.shell (starts at login) (see bellwether doctor)");
        assert!(!n[0].opens_login_items, "information only");
        let ask = if cfg!(windows) { "Turn the brain agent on in Startup apps…" } else { "Approve the brain agent in Login Items…" };
        assert_eq!(n[1], Notice { text: ask.into(), opens_login_items: true });
        // The click opens the pane, through SMAppService; the menu never registers or
        // unregisters an item. (tester-m3 checks that tray.rs runs no command and writes
        // no file.)
        let src = include_str!("tray.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        assert!(code.contains("\"login-items\" => {") && code.contains("crate::login_items::open_settings()"));
        assert!(!code.contains("register("), "the tray changes no login item");
    }

    /// Jeff's relabel (deviation 61): the ids and what they do are unchanged; only the words
    /// say which one keeps the "!" (Quiet) and which hides everything (Hide everything).
    #[test]
    fn the_switches_say_what_they_hide() {
        assert_eq!(menu_words(0, false, false), "Quiet (alerts only), Hide everything (for screen sharing), Show labels, Pet, Quit");
        assert_eq!(menu_words(1, true, false), "1 notice(s), Quiet (alerts only), Hide everything (for screen sharing), Show labels, Pet, Set up Bellwether…, Quit");
        assert_eq!(menu_words(0, true, true), "Quiet (alerts only), Hide everything (for screen sharing), Show labels, Pet, Set up Bellwether…, Check for Updates…, Quit");
        let src = include_str!("tray.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        // (Split, so tester-m3's scan of tray.rs for menu ids doesn't count these.)
        assert!(code.contains(concat!("CheckMenuItem::with_", r#"id(app, "mute", QUIET,"#)) && code.contains(concat!("CheckMenuItem::with_", r#"id(app, "hide", HIDE,"#)));
        assert!(code.contains(r#""mute" => {"#) && code.contains(r#"let action = if brain.muted() { "unmute" } else { "mute" };"#), "Quiet is still the brain's mute");
        assert!(code.contains(r#"if id == "hide" {"#) && code.contains("k.hidden = !k.hidden;"), "Hide everything is still shell-state's hidden");
        assert!(!code.contains("Mute (do not disturb)") && !code.contains("\"Hide the strip\""));
    }

    /// Deviation 135: a line from the brain thread is never lost. Before the tray exists it
    /// waits in LATE, which `build` drains into the notices while holding it; afterwards it
    /// goes straight into the menu, information only (disabled).
    #[test]
    fn a_late_notice_waits_for_the_tray_or_joins_the_menu() {
        let src = include_str!("tray.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        let late = code.split("pub fn late_notice(").nth(1).unwrap().split("\n}\n").next().unwrap();
        assert!(late.contains("let Some(items) = app.try_state::<TrayItems>() else {\n        late.push(text);"));
        assert!(late.contains("&text, false, None::<&str>)"), "information only");
        let build = code.split("pub fn build(").nth(1).unwrap().split("\n}\n").next().unwrap();
        assert!(build.find("let mut late = LATE.lock().unwrap();").unwrap() < build.find("late.drain(..)").unwrap());
        assert!(build.find("app.manage(TrayItems").unwrap() < build.find("drop(late);").unwrap(), "held until the tray is managed");
    }

    #[test]
    fn the_pet_menu_offers_the_loadable_pets_and_checks_the_current_one() {
        let pets = serde_json::json!({ "current": "brah", "list": [
            { "name": "brah", "kind": "bundled", "title": "Aviator goose" },
            { "name": "bellwether", "kind": "bundled", "title": "Bellwether sheep" },
            { "name": "mine", "kind": "imported", "title": "" },
            { "name": "rock", "kind": "imported", "title": "Rock & roll" },
            { "name": "stale", "kind": "imported", "problem": "changed after it was imported" },
        ] });
        let (choices, current) = pet_choices(&pets);
        let want = [("bellwether", "Bellwether sheep (bellwether)"), ("brah", "Aviator goose (brah)"), ("mine", "mine"), ("rock", "Rock && roll (rock)")];
        // The sheep first, though "Aviator goose" sorts before it.
        assert_eq!(choices, want.map(|(n, l)| (n.to_string(), l.to_string())));
        assert_eq!(current, "brah");
        let src = include_str!("tray.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        let arm = code.split("id if id.starts_with(\"pet:\") => {").nth(1).unwrap().split("\"setup\" => {").next().unwrap();
        assert!(arm.contains("crate::onboarding::switch_pet(&app, &name)") && arm.contains("check_pet(&app);"));
    }

    /// Milestone 9: the item only asks updater.rs to check (on its own thread); the tray
    /// itself installs nothing.
    #[test]
    fn check_for_updates_only_starts_a_check() {
        let src = include_str!("tray.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        let arm = code.split("\"updates\" => {").nth(1).unwrap().split('}').next().unwrap();
        assert!(arm.contains("crate::updater::check_in_background(app, crate::updater::Trigger::Tray);"));
        assert!(!code.contains("download_and_install") && !code.contains("UpdaterExt"));
    }
}
