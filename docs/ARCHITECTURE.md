# How Bellwether is built

This is for contributors: what the pieces are, how they fit, and why they are the way
they are. To build and test from a checkout, see [DEVELOPMENT.md](DEVELOPMENT.md). To use
Bellwether, see the [README](../README.md).

Bellwether runs on macOS, and on Windows with the sheep along the taskbar. Where the two
differ, this page says so.

## The pieces

Bellwether is one Rust executable that runs in three modes, chosen by its arguments
(`shell/src-tauri/src/dispatch.rs`):

| Started as | Mode | What it does |
|---|---|---|
| no subcommand (Finder, a login item, the Start menu) | **app** | the strips, the tray icon, the setup window |
| `Bellwether serve` | **brain** | the HTTP listener the hooks post to; never starts Tauri, a window or a webview |
| `bellwether <subcommand>` | **CLI** | `status`, `hooks`, `doctor`, `token`, `pets`, `autostart`, … |

The code is split so that the platform-neutral parts can't pull in a window system by
accident:

- `crates/core`: pure logic with no I/O beyond files. The flock (the session model),
  hook-event normalising, redaction, config, the token, the hook installer with its
  lossless JSON and its diff, `state.json`.
- `crates/brain`: the HTTP server (tokio and hyper), the CLI's commands, doctor, pets,
  migration. Depends on core. Builds for macOS, Windows and Linux.
- `shell/src-tauri`: the Tauri 2 app. It owns the `main`, so it is also the CLI and runs
  `serve`. Everything that touches the window system lives here.
- `shell/src/`: the web side, plain JavaScript with no build step. `main.js` runs a strip;
  `onboarding.*` is the setup window. `shell/src/player/` draws the pets and is pure
  (no DOM), tested with `node --test`.
- `pets/`: Bellwether's own pets, as text sources.

### Why one executable

The brain and the app come from the same file, so they always have the same version and
the same signature, and an update replaces both at once. A separate helper binary would
need its own build step and signature, and could drift from the app's version; a brain
and a strip of different versions would disagree about `/state`.

On Windows there is a second executable, `bin\bellwether.exe`, built from the same
workspace (the `console-cli` feature, `src/bin/bellwether.rs`). `Bellwether.exe` is a
GUI-subsystem program: its output never reaches the terminal that started it and the
prompt comes back before it finishes. The CLI needs a console program. It lives in `bin\`
because NTFS, like APFS, ignores case, so `Bellwether.exe` and `bellwether.exe` can't share
a folder. Attaching the GUI exe to its parent's console was rejected: the prompt returns
at once and exit codes are lost.

On macOS the CLI reaches PATH as a lower-case symlink to the app's executable (Homebrew's
`binary`, or `~/.local/bin/bellwether` from the setup window). The lower-case name is how
the binary tells a CLI call from a Finder launch.

### From a hook event to a sheep

1. Claude Code runs a hook: an HTTP `POST` to `http://127.0.0.1:<port>/hook` with the
   event's JSON, the `X-Bellwether-Token` header, and terminal headers filled from the
   session's environment (`TERM_PROGRAM`, `ITERM_SESSION_ID`, `WT_SESSION`, `TMUX_PANE`,
   `HERDR_PANE_ID`, …; `ENV_HEADERS` in `crates/core/src/hooks.rs`).
2. The brain checks the guards, answers an empty `204`, and only then parses the body
   and hands the event to the state machine.
3. The flock (`crates/core/src/flock.rs`) is a pure reducer: events and clock ticks in,
   sheep and lambs with their states and alerts out. Free text (a Bash command, a
   notification) is normalised, redacted and cut short before it is kept.
4. The app long-polls `GET /state?after=<rev>` and keeps the latest snapshot. It works out
   which monitor each sheep belongs on and opens a strip there.
5. Each strip's webview asks the app for snapshots through a Tauri command. The player
   turns them into animation. The webview never talks to the brain and never sees the
   token.

A sheep is keyed by its terminal, not its session: the innermost of herdr pane, tmux
pane, iTerm2 tab, Terminal.app session or Windows Terminal pane (`identity_of`). So
`/clear` and `/resume` in the same pane keep the same sheep, and its colour and slot
survive restarts in `state.json`.

## The hook guarantees

Bellwether must never get in Claude Code's way. Three rules make sure of that.

- **`/hook` never sends a body.** Claude Code reads a JSON body from a hook as a decision
  (approve a permission, block a tool call). The handler returns a `HookAnswer`, which is
  either an empty `204` or an empty `403`, and the only way to turn it into a response
  gives an empty body type. Writing a body doesn't compile (`crates/brain/src/hook.rs`).
- **Every hook entry has `timeout: 1`.** A hung brain stalls a tool call by one second at
  most, not Claude Code's default of minutes. Doctor fails any entry above 2 s.
- **Hooks fail open.** Entries never set `onFailure`, so Claude Code's default
  (`continue`) applies. With the brain down, a session shows a "hook error" line and
  carries on. Doctor fails any Bellwether entry with `onFailure: "block"`.

Past the guards, everything fails open and silent: a malformed, oversize (over 8 MiB) or
unknown event still gets `204`. The answer goes out before the body is parsed. If the
state machine's queue is full, the event is counted as `dropped` in `/health` rather
than making the hook wait.

The hooks are HTTP hooks, not command hooks, on purpose: there is no process to start,
and on Windows no shell quoting or path problems.

## The brain's HTTP API

The brain binds `127.0.0.1` only. That is a constant, not configuration (`host` in
`config.json` is refused). The default port is `47417`; `port` in `config.json` changes it.

| Route | Token | What it does |
|---|---|---|
| `POST /hook` | yes | takes a hook event; always an empty `204`, or an empty `403` |
| `GET /health` | no | `{ok, name, version, pid, port, lastEventAt, mode, counters}` |
| `GET /state` | yes | the snapshot; `?after=<rev>&wait=` long-polls for a newer one |
| `POST /control` | yes | `mute`, `unmute`, `dismiss`, `placed`, `reload-token`, `stop` |
| `OPTIONS` anything | | an empty `405`, no CORS headers |
| anything else | | an empty `404` |

The guards on `/hook`, in order, each an empty `403`: an `Origin` header (a web page, or
DNS rebinding); a `Host` other than `127.0.0.1:<port>` or `localhost:<port>`; a
`Content-Type` other than `application/json` (which forces a browser preflight that is
never answered); a wrong or missing token, compared in constant time over sha256
digests. Headers must arrive within 10 s and the whole request within 30 s.

The brain runs on a single-threaded tokio runtime. One task owns the flock and is its only
writer; snapshots go out on a watch channel, which is exactly what the long poll needs.
`state.json` is written on a thread of its own (`crates/brain/src/saver.rs`), so a slow disk
never holds up the runtime that answers hooks.

### The token

The token is anti-spoofing: it stops another local program or a browser tab from posting
fake bubbles. It lives in `hook-token` in the app's data folder, one line, readable only
by the user (mode 0600 on macOS; a protected DACL for the user's SID on Windows,
`crates/core/src/acl.rs`). `BELLWETHER_HOOK_TOKEN` overrides it.

It is a plain file, not the Keychain or Credential Manager, because Claude Code needs it
as a literal header value in `settings.json` anyway. Claude Code can only expand
variables from its own environment, which a session started from any terminal won't
have. With the plaintext copy unavoidable, a secret store would add prompts and
signature-tied access rules without hiding anything.

`bellwether token rotate --write` writes a new token, rewrites the hook entries, and
tells the running brain through `/control reload-token`. For one minute the brain accepts
both tokens, so sessions that haven't reread their settings don't show errors.

## Processes

There are two long-lived processes: the **brain** (`serve`) and the **app** (the strips
and the tray). On macOS both run the same executable. A Windows install runs the brain
from its own windowless exe, `bin\bellwether-brain.exe`, so Task Manager can tell the two
apart.

The brain is its own process so that it keeps answering hooks while the strip is quit,
hidden or has crashed. A webview hang must never take `/hook` down. The tray's Quit quits
the app only.

The rules every OS follows:

- **The app uses whatever brain answers on the port.** If none does, it starts its own
  executable as `serve`. That child carries `BELLWETHER_PARENT_PID` and exits within a
  second of the app going, even if the app is killed outright.
- **A brain the app didn't start is never stopped by it.** A login brain, or one you ran
  by hand, is left alone.
- **One brain per port.** The second one fails to bind and exits.
- **One app per port.** The single-instance lock is keyed by the port, so a test build on
  another port runs beside the installed app. A second launch hands its arguments to the
  first and quits.
- **After an update**, the app compares its version with `/health`. If the brain on the
  port is this install's own and runs another version, the app restarts it. Any other
  brain is left alone, with a line in the log, and doctor says what to do.

### macOS

- **Start at login** uses SMAppService for both processes (`login_items.rs`). The brain is
  a login agent whose plist ships inside the signed bundle
  (`shell/src-tauri/macos/<bundle id>.brain.plist`, `BundleProgram` the app's own
  executable with `serve`, `KeepAlive` on a crash). The app is the main-app login item.
  Nothing is written to `~/Library/LaunchAgents`. Both show under Bellwether in System
  Settings > Login Items, and the user can switch them off there.
- **Restarting the brain** after an update is `launchctl kickstart -k` on the agent, only
  when launchd's pid for that label is the pid `/health` reports (`agent.rs`).
- **Stopping a child brain** is SIGTERM, then SIGKILL after 2 s.
- **Permission prompts** go to whichever process asks. A prompt raised by the CLI under
  Terminal would ask for Terminal's access, so the CLI hands such actions to the app
  through LaunchServices (`open … --args --action <name>`) and reads the outcome from a
  file (`actions.rs`).

### Windows

- **Start at login** is two `REG_SZ` values under
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (`winstart.rs`): `Bellwether` (the
  app) and `Bellwether Brain` (`bin\bellwether-brain.exe serve`, which Task Manager's
  Startup apps lists as "Bellwether brain"). No admin is needed, and both show in
  Settings > Apps > Startup. Whether the user turned one off there is read from
  `…\Explorer\StartupApproved\Run` (first byte `02` on, `03` off). That layout isn't
  documented by Microsoft, so anything else reads as unknown, never as off. Bellwether
  never writes that key: turning an item back on is the user's choice.
- **No keep-alive.** A Run value has nothing like launchd's `KeepAlive`. While the app
  runs and the brain starts at login, the app checks `/health`; after 10 s with no answer
  it starts a detached brain (no `BELLWETHER_PARENT_PID`, so it outlives the app, as a
  login brain would). With the app quit too, nothing restarts the brain until the next
  login.
- **Stopping a brain** uses `/control {"action": "stop"}`, with the token. Windows has no
  SIGTERM for a windowless process. The brain saves `state.json` and exits. The app tries
  the current token first, then the one the brain started with (a rotation may have
  happened since), and ends the process after 2 s if the stop wasn't taken.
- **The port** is bound with `SO_EXCLUSIVEADDRUSE`. Without it, Windows lets a second
  socket share a port another holds, and two brains would run at once.
- **The app** is found and asked to quit through the single-instance plugin's hidden
  window, with the same message a second launch sends.

Rejected on Windows: a Windows service (needs admin and runs in session 0, away from the
user's files) and Task Scheduler (COM or XML for little gain, and not in the Startup
list). `tauri-plugin-autostart` covers only the app itself and can't report the
Task Manager switch.

## Files

Every file Bellwether keeps is in one data folder. `BELLWETHER_HOME` replaces it (tests
and development); logs then go to `<home>/logs/`.

| | macOS | Windows |
|---|---|---|
| Data | `~/Library/Application Support/Bellwether/` | `%APPDATA%\Bellwether\` |
| Logs | `~/Library/Logs/Bellwether/` | `%APPDATA%\Bellwether\logs\` |
| The user's home | `$HOME` | `%USERPROFILE%` (then `HOME`) |

In the data folder:

- `hook-token`: the token, readable only by the user.
- `config.json`: optional; every key has a default. `config.example.json` lists them.
  The app reads it at start, so a change needs `bellwether shell restart`, except for the
  pet (below). When Bellwether changes a key (the pet), the rest of the file keeps its
  lines.
- `state.json`: Quiet, and per sheep identity its colour, slots and label. The flock
  itself is not saved; it is rebuilt from incoming events.
- `shell-state.json`: the app's own switches (Hide everything, Show labels, setup done).
- `installs.json`: which hook events an install created, keyed by the settings file's
  real path.
- `backups/`: a copy of the settings file before each hook install or uninstall.
- `pets/` and `pets.user.lock.json`: imported pets and their pins.

Files are written through a temporary file and a rename, so a crash leaves the old file or
the new one, never a torn one. On Windows a rename fails while another program holds the
file open (an editor, a virus scan, Claude Code's file watcher), so writes retry for up to
a second before giving up with a message naming the file.

All home-folder lookups go through `user_home()` in `crates/core/src/paths.rs`. On Windows
`HOME` is often unset, and Git Bash sets its own.

### Editing Claude Code's settings

Hooks go into the user's settings file: `~/.claude/settings.json`, or
`$CLAUDE_CONFIG_DIR/settings.json` when that is set, on every OS. Bellwether never writes
project, local or managed settings.

- **Preview, then confirm.** `bellwether hooks install` shows the exact diff, token
  masked, and writes nothing. `--write` (or Install in the setup window) applies exactly
  that preview. If the file's sha256 changed since the preview, the write is refused and a
  fresh preview is shown.
- **Only its own entries.** A handler is Bellwether's if and only if it is an HTTP handler
  whose URL is exactly `http://127.0.0.1:<port>/hook`. Nothing else is touched, reordered
  or deduplicated, and `assert_others_preserved` checks that before every write.
- **Byte fidelity.** Install then uninstall gives back the same bytes. The installer uses
  its own lossless JSON (`crates/core/src/lossless.rs`): number literals, key order,
  escapes, indentation, the file's newline style and a UTF-8 byte order mark are all kept.
  `serde_json`'s `arbitrary_precision` would have kept numbers too, but Cargo turns
  features on for the whole binary, so it would change number handling inside Tauri.
- **A backup first,** in `backups/`, readable only by the user (it holds the token).
- **Development and tests** never touch the real file: they use `hooks print --out` and
  `claude --settings`, or `--settings <copy>`.

## The strip

A strip is a Tauri webview window per monitor: borderless, transparent, always on top,
never focusable, not in the Dock, taskbar or app switcher, and click-through.

- **Click-through by polling** (`clickthrough.rs`). Every strip ignores the mouse by
  default, so clicks fall through to whatever is underneath, in any app. A thread polls
  the cursor at 30 Hz and tests it against the sprite boxes each webview reports; only
  while the cursor is over a sheep does that window take the mouse. A click that lands
  within one poll of the cursor arriving may fall through.
- **Never takes focus.** A click on a sheep doesn't take focus from the terminal.
- **The page must not be throttled.** A mostly transparent window can look hidden to the
  webview, which then slows its timers. On macOS the shell turns off WebKit's occlusion
  detection with a private selector, guarded by `respondsToSelector:`, so a future macOS
  without it fails soft. Doctor warns when it wasn't applied.

### Where it stands

The strip fills the bottom `strip.heightPx` of each monitor's **work area**, the part of
the screen the system leaves to apps.

- **macOS:** the work area already leaves out the Dock and the menu bar, so the strip sits
  just above a shown Dock, or on the screen's bottom edge when the Dock is hidden or on a
  side. With Accessibility granted, the shell also reads the Dock's exact extent (`ax.rs`)
  so sheep can stand on the Dock itself; without it they use the full width.
- **Windows:** the work area leaves out a shown taskbar, so its bottom edge is the
  taskbar's top edge (`desktop.rs`). An auto-hidden taskbar or one on another edge puts
  the strip on the screen's bottom. The taskbar is never asked for: `SHAppBarMessage`
  only knows the primary taskbar and is unreliable with auto-hide, and registering as an
  app bar risks reserving screen space by mistake. The strip re-reads every monitor every
  2 s, so a taskbar that moves or resizes is followed. The taskbar spans the monitor, so
  sheep use the whole width.

Windows-only window work:

- **`WS_EX_TOOLWINDOW`** keeps strips out of Alt-Tab as well as the taskbar. tao rewrites
  the extended style whenever a flag changes, so `win.rs` subclasses the window and adds
  the style back on every change, rather than setting it once.
- **Kept on top.** Windows can drop a window's topmost state (Start, the taskbar, a
  full-screen app, Explorer restarting). The shell puts each strip back on top every 2 s
  and on every foreground change, without activating it.

### Monitors and DPI

- **macOS** compares everything in one global space of points.
- **Windows** with per-monitor DPI awareness gives the cursor, monitors and windows in
  physical pixels of one virtual screen. Dividing each by its own scale, as macOS does,
  puts a 150% monitor inside its neighbour. So on Windows physical pixels are the shared
  space, and logical pixels are used only inside one strip (`desktop::Space`). Strip frames
  are set in physical pixels, and a strip is put back to its frame after a scale change.

### Which monitor a sheep goes to

Each sheep lives on the monitor that holds its terminal window (`placement.rs`, pure and
tested with made-up monitors). It is located when it first appears, on each new alert,
every `strip.relocateSec`, and when the displays change. A sheep that can't be placed
lives on the primary monitor. The primary monitor always has a strip; another has one
while a sheep lives there. Slots on other monitors are remembered by the brain (the
`placed` control), so a sheep comes back to the same spot.

## Clicking a sheep

A click brings the session's terminal forward. It fires when the button comes up, because
a press can't know yet whether it will be a drag.

The locator (`locator.rs`) runs a chain of strategies, `locator.strategies`. Each needs
some of the terminal headers; the chain skips a strategy whose headers are missing, stops
at the first exact result, and keeps the first app-level result in case nothing does
better. Every outside call goes through a seam (`Runner`, `Windows`, `Native`), so tests
never run AppleScript, herdr or a real process list.

- **Finding the window** needs no permission. The locator finds the session's `claude`
  process whose environment carries the session's markers (`WT_SESSION`, `TMUX_PANE`, …),
  walks up its parents to the first process that owns a visible window, and reads that
  window's bounds. Window titles are never read.
- **herdr.** herdr's server owns the panes and outlives its clients, so walking up from
  `claude` never reaches a window. The walk starts from the attached `herdr` client
  instead, and a click runs herdr's own CLI to select the workspace, tab and pane before
  raising the host window. The same on both OSes.
- **macOS:** the process list comes from `ps`. AppleScript (with the Automation
  permission) selects the exact iTerm2 tab or Terminal window. Without the permission it
  works by app: the app comes forward. `"locator": {"appleScript": false}` turns
  AppleScript off.
- **Windows:** a Toolhelp snapshot gives the processes, and the marker variables are read
  from the process's own memory, only for the user's own processes; only marker names
  are matched, nothing else is kept. The window comes forward with `SetForegroundWindow`
  (restored if minimised). Windows only lets the process that had the last input change
  the foreground, so if that is refused the shell retries once while sharing the
  foreground window's input state, and failing that flashes the window's taskbar button.
  A Windows Terminal *tab* can't be selected: nothing maps a `WT_SESSION` to a tab.

### Dragging

Press on a sheep and move 4 px to carry it along the strip, onto another monitor's strip
if you like. The drag is cosmetic: nothing depends on it, nothing about it is saved, and
it ends when the app restarts, the session ends or the monitor goes. Every setting stays
reachable through the tray and the CLI.

- The pressed strip's webview owns the gesture (`player/drag.mjs`). The shell owns the
  cursor's position across monitors and the drop records, in memory, because webviews
  reload (a pet change reloads every strip).
- While a sheep is held, the pressed window takes the mouse whatever its boxes say. A
  fail-safe (no mouse button down for 250 ms) ends the hold, so a lost release can never
  leave a whole strip swallowing clicks.
- A dropped sheep gives way to sheep in their slots, never the other way round: slots are
  the kept contract, a drop is a passing choice.

## Privacy

### What is shown

Bubbles show the tool and one detail (a command, a file name, a host). The brain keeps only
that much free text, and cleans it in order: normalise (NFKC, invisible characters out),
redact, then truncate, so a secret cut at the truncation point can't leave a recognisable
prefix (`crates/core/src/redact.rs`). Anything that looks like a secret becomes `•••`.
User patterns (`bubble.redactPatterns`) are compiled by Rust's `regex`, which guarantees
linear time on text a prompt injection could shape; look-around and backreferences are
refused as a config error. `bubble.detail: "tool"` shows only the tool's name.

Logs have one line per event or sheep, never a bubble's text or a command. The token is
masked (its first four characters and "…") in everything a person sees: previews, doctor,
logs.

### Screen sharing and full screen

The strip hides itself, whole, while:

- the tray's *Hide everything (for screen sharing)* is on (kept in `shell-state.json`);
- a program in `privacy.sharingProcesses` (per OS) is sharing, with
  `privacy.hideWhenSharing`. The process list is read every 500 ms. On Windows, Zoom's
  `CptHost.exe` and the new Teams run for the whole meeting, so they count only while
  their sharing border window is on screen (`SHARING_WINDOWS` in `privacy.rs`);
- a full-screen app covers its monitor, with `privacy.hideWhenFullscreen`. On macOS a
  full-screen Space needs no detector: the strip isn't allowed on those Spaces. An app
  that does its own full screen on an ordinary Space hides only its monitor's strip.
  On Windows a full-screen window is an ordinary window, so a detector compares the
  windows over each monitor with its rectangle, and asks the shell
  (`SHQueryUserNotificationState`) for the cases a rectangle misses.

It comes back 2 s after the reason has gone, so a share that stops and starts doesn't
flash it. A meeting in a browser can't be detected; the README says to use Hide
everything first.

**Capture exclusion** (`privacy.captureExclusion`) asks the system to leave the strip out
of screen captures. Its default differs by OS: on for macOS (`sharingType none`, which
newer capture APIs may ignore, so it isn't relied on), off for Windows
(`WDA_EXCLUDEFROMCAPTURE`), because there it also takes the sheep out of the user's own
screenshots. One key with a per-OS default, rather than a second key, as
`sharingProcesses` already differs by value, not by name. `config.example.json` leaves it
out so each OS gets its default.

## Pets

Bellwether plays the [desktopPet](https://github.com/Adrianotiger/desktopPet) format: one
`animations.xml` with an embedded sprite sheet and its animation table. The player reads
only the parts it uses (`player/pet.mjs`). One pet draws the whole strip.

- **Built-in pets** (`bellwether`, the default; `brah`; `bryan`) are drawn as text: a
  palette and grids of characters in `pets/<name>/src/`, built into `animations.xml` by
  `scripts/build-pet.mjs`. Text sources can be read in a diff and rebuilt exactly.
  `pets/SPEC.md` describes the source form and each pet.
- **Pins.** `pets.lock.json` holds each built-in pet's sha256 (and the eSheep's, for
  development). The strip draws a pet only while its file matches its pin; imported pets
  are pinned in `pets.user.lock.json`. A changed file is refused with a line in the log.
- **The session colour** goes on the pet through three mask tones (`mask-dark`,
  `mask-mid`, `mask-light`, fixed magentas). The tinter recolours any pixel in its hue
  window, so the build refuses any other colour that falls inside it. On the built-in
  pets the mask is the headgear (a flight helmet, or a hat of the pet's own), so every
  pet carries the colour on its head.
- **Switching.** The setup window, the tray's *Pet* submenu and `bellwether pets use`
  write `pets.default` with the same code (`crates/brain/src/pets.rs`). The first two then
  reload the strips. The CLI only writes the file: the app looks at `config.json` and
  `pets.user.lock.json` once a second, takes a changed `pets.default` (and
  `pets.animationMap`, nothing else), reloads the strips and refreshes the submenu. A pet
  it can't load, or a file it can't read, leaves the current pet. A development build, and
  an app started with `BELLWETHER_CONFIG`, doesn't watch and greys the submenu out.
- **Reserved names.** `pets import` refuses the built-in names, compared without case and
  trailing dots or spaces, so an imported file is never mistaken for a built-in pet.
- **Imports** (`bellwether pets import`, or the setup window's Import…) are checked,
  copied into the data folder and pinned. The file picker is opened from Rust, so no
  webview gets a file-system or dialog permission.
- **Licence and provenance.** Everything in `pets/` is CC0-1.0. The art is drawn only from
  the written descriptions in `pets/SPEC.md`: no reference images, no fetched or traced
  art, no third-party characters or trademarks. The eSheep itself is never committed or
  bundled, because its licence is unclear.

## The webviews' surface

Webviews get the minimum. The strip capability (`capabilities/strip.json`) allows only the
strip's own commands; the setup window's (`capabilities/onboarding.json`) allows only its
own, and each of those also checks the caller's window label in Rust. No plugin permission
(fs, shell, http, dialog, updater, clipboard) is granted to either. Arguments are enums or
opaque ids, never paths, file contents or tokens. Tests pin each capability's exact list,
so a new command can't be added without a review. Setup steps that don't apply on an OS
are hidden by `setup_status`, not removed, so both OSes share the same capability files.

## Updates, packaging and signing

- **Updates** use `tauri-plugin-updater`, driven from Rust only: a check 10 s after start
  and then daily (`updates.check: "off"` turns those off), and the tray's *Check for
  Updates…*. A native dialog asks before installing (NSAlert on macOS, a message box on
  Windows). The plugin refuses anything not signed with the updater key in
  `tauri.dist.conf.json`, or signed for another version. Development, test and ad-hoc
  builds never update themselves, and `shell.log` says why. On macOS the plugin swaps the
  bundle and the app relaunches. On Windows the app first stops the brain (so it saves
  `state.json`), then the plugin runs the new installer with a progress window and no
  questions, and exits; the installer starts the new app, which starts the new brain.
- **One feed for every platform:** `latest.json` on the latest GitHub release, one entry
  per platform (`darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`), all signed with the
  same updater key. `release.mjs assets` makes each platform's files and `release.mjs
  merge` joins them into one release.
- **macOS:** a universal `Bellwether.app`, signed with Developer ID, hardened runtime,
  notarized, in a stapled DMG, plus a Homebrew cask. The bundle id
  (`tauri.dist.conf.json`) must never change: macOS ties Accessibility and Automation
  grants to it and the Team ID. Development builds use `local.bellwether`, so they never
  share grants or login items with the installed app.
- **Windows** ships as a per-user NSIS installer (no admin), built by
  `scripts/build-windows.mjs` from `tauri.dist.conf.json` plus
  `tauri.windows.dist.conf.json`. It installs into `%LOCALAPPDATA%\Bellwether`:
  `Bellwether.exe`, `bin\bellwether.exe` (the console CLI), `bin\bellwether-brain.exe`
  and `pets\`. Its own steps are in `shell/src-tauri/windows/nsis-hooks.nsh`. Installing
  over a running brain or CLI renames their exes aside (Windows allows renaming a running
  exe, not replacing it). Uninstalling, but not updating, runs `hooks uninstall`,
  `autostart uninstall` and `path uninstall` first, so no hook is left waiting for a
  brain that is gone. Before those it notes what was set up (`reinstall save`, into
  `reinstall.json`): an upgrade run by hand uninstalls the same way (Tauri's default
  choice), so the install that follows puts back what the note lists (`reinstall
  restore`), and so does an uninstall that stops halfway. A note older than 15 minutes is
  ignored. The user's files in `%APPDATA%\Bellwether` stay, as on macOS.
  Signing (Authenticode) and winget are issues #17 and #18.
- How releases are cut is in [RELEASING.md](RELEASING.md).

## One codebase, two OSes

- **macOS behaviour never changes for Windows.** Shared code keeps the macOS tests and the
  golden vectors as they are. A Windows difference goes behind a per-OS seam
  (`cfg(windows)`, a platform check, a per-OS default), never a changed default.
- **Pure first.** Every decision that can be a pure function is one, outside
  `cfg(windows)`, so the Mac's `cargo test` runs it: the taskbar edge, the strip frames,
  the desktop space, the full-screen rule, the Run-value text, the Task Manager switch,
  the locator's walk. Only thin FFI sits behind `cfg(windows)` (`win.rs`, `winlocate.rs`,
  `winstart.rs`, `winpath.rs`).
- **One player.** The webview player is JavaScript on every OS. A native renderer per OS
  was rejected: it would fork the player.
- **Names.** No test target, binary or package name may contain `install`, `setup`,
  `update` or `patch`: Windows asks for elevation before running such an exe.
  `test/windows.test.mjs` enforces it.

## Testing

Details are in [DEVELOPMENT.md](DEVELOPMENT.md#tests). The shape of it:

- **The Node suite drives the built binary.** `npm test` runs `test/*.test.mjs` against
  the development build, as a black box: HTTP, CLI output and exit codes. The player is
  tested in Node directly.
- **Isolation.** The test preload gives every test a temp home and a config on another
  port, and fails the run on any use of port 47417 or any read or write of the real
  `~/.claude/settings.json`. Don't work around it.
- **Golden vectors and the frozen sample.** The Rust brain replaced an earlier Node brain
  and must answer as it did. `test/fixtures/*-vectors.json` and `installer-vectors/` hold
  hand-written cases, checked by both cargo and the Node suite; a new case is written by
  hand and reviewed like code. `test/fixtures/frozen/` holds generated cases with the Node
  brain's answers, frozen before it was deleted, and is never edited: a case that should
  answer differently goes into the vectors instead. The golden flock fixtures
  (`test/fixtures/s*.jsonl`) pin the reducer's transitions byte for byte.
- **The `conformance` feature** adds hidden `__` commands the suite uses. No release build
  has it.
