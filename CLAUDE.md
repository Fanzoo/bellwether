# CLAUDE.md

Guidance for Claude Code (and other coding agents) working in this repository. Human
contributors: the same rules apply to you; `docs/DEVELOPMENT.md` has the detail.

## What this is

Bellwether shows one sheep per Claude Code session along the macOS Dock or the Windows
taskbar. It is one Rust executable:

- `crates/core`, `crates/brain`: the brain (the HTTP server the hooks post to, the
  session model, the CLI's logic).
- `shell/src-tauri`: the Tauri 2 app (the strip, the tray, the setup window, the CLI
  entry point). Its web side is `shell/src/` (plain JS, no build step).
- `pets/`: the built-in pets, as text pixel sources built by `scripts/build-pet.mjs`.
- `test/`: the Node test suite (`node --test`), which drives the built binary.
- `scripts/`: development and release scripts (Node, no dependencies).
- `docs/`: `DEVELOPMENT.md` (start here: building, running, testing), `ARCHITECTURE.md`
  (how the pieces fit and why), `RELEASING.md`.

Older code comments cite plan IDs (`D8`, `M10a`, `W6-2`). The plans they refer to are kept
in the git tag `plans-archive`, not in the tree.

## Commands

```
npm run build:dev      # the development binary (needed before npm test)
npm test               # the Node suite against it (runs build:dev first)
npm run test:cargo     # the Rust tests
node scripts/build-pet.mjs --check
git diff --check
```

Node 22 (see `engines` in package.json) and stable Rust. A single test file:
`node --import ./test/setup.mjs --test test/<name>.test.mjs`.

Windows: see "Windows" in `docs/DEVELOPMENT.md`. Clone with
`core.autocrlf false`: the fixtures and pinned pets are compared byte for byte.

## Rules that protect the user's machine

These are enforced by the test harness; don't work around them.

- **Never use port 47417** (the installed app's port) in development or tests.
- **Never read or write the real `~/.claude/settings.json`** (or
  `%USERPROFILE%\.claude\settings.json`). Hook install and uninstall run against a
  scratch file passed with `--settings`.
- Don't read the checkout's `.env`, and don't write under `data/` from tests.
- Development and test runs use their own home (`BELLWETHER_HOME`), never the installed
  app's data folder.

## Conventions

- **Don't change macOS behaviour for Windows.** Shared code keeps the macOS tests and the
  conformance suite as they are; a Windows difference goes behind a per-OS seam
  (`cfg(windows)`, a platform check), not a changed default.
- **Tests come with the change.** A behaviour change gets a test that fails without it.
  The golden vectors in `test/fixtures/` are written by hand and reviewed like code; the
  frozen sample (`test/fixtures/frozen/`) is never edited.
- **Docs move with the code.** If behaviour a user sees changes, update the README and
  `docs/DEVELOPMENT.md` in the same change, and `docs/ARCHITECTURE.md` if how the
  pieces fit changes. Docs describe how things work, not the state of work in progress:
  that goes in issues and PRs.
- **Pet art** is drawn only from a written description in `pets/SPEC.md`: no reference
  images, no fetched or traced art, and no third-party characters, logos or trademarked
  shapes. Everything in `pets/` is CC0-1.0.
- **Writing style** (docs, comments, log lines, UI text): plain, short sentences; say
  what happens, not what it is called internally.
- **Commits:** a short subject in the form `Area: what changed`, then a body saying why.
  No AI attribution trailers (`Co-Authored-By: Claude …`, "Generated with Claude Code")
  in commit messages or PR descriptions.

## Working as an agent here

- Commit, push, open PRs, or comment on GitHub only when asked.
- Branch from `main`; never push to `main` directly.
- Run the relevant tests before saying something works, and say what you didn't run.
