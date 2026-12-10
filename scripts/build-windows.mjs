#!/usr/bin/env node
/**
 * Builds Bellwether's Windows installer: an unsigned, per-user NSIS `-setup.exe` (no
 * administrator; it installs into %LOCALAPPDATA%\Bellwether). Signing comes later (#17).
 *
 *   node scripts/build-windows.mjs          on Windows (CI's `windows` job)
 *   node scripts/build-windows.mjs --xwin   on a Mac, cross-built with cargo-xwin (best
 *        effort: also needs NSIS, `brew install nsis`, besides build-windows-test.mjs's tools)
 *   node scripts/build-windows.mjs --debug --updater-pubkey <file.pub>
 *        a debug installer for testing the updater (docs/RELEASING.md, "Testing the updater
 *        locally"): it reads BELLWETHER_UPDATE_ENDPOINT and trusts the given key. Its exes
 *        open a console window. Never for users.
 *
 * What it does:
 *   1. builds the three exes: Bellwether.exe (the app), bin\bellwether.exe (the console
 *      CLI, `--features console-cli`) and bin\bellwether-brain.exe (the brain, no window);
 *   2. puts the two bin\ exes in shell/src-tauri/target-dev/windows-dist/bin/;
 *   3. runs `tauri build --bundles nsis` with one overlay: tauri.dist.conf.json (the
 *      permanent identifier, the updater feed and key, the bundled pets) merged with
 *      tauri.windows.dist.conf.json (NSIS, per user, the bin\ exes, the installer's own
 *      steps in windows/nsis-hooks.nsh), every path made absolute.
 *
 * The installer lands in shell/src-tauri/target-dev/release/bundle/nsis/ (under
 * target-dev/x86_64-pc-windows-msvc/ with --xwin). It is never the test folder's build
 * (scripts/build-windows-test.mjs): it uses the installed app's home and port.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AGENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_DIR = path.join(AGENT, 'shell', 'src-tauri');
const TARGET_DEV = path.join(TAURI_DIR, 'target-dev');
const TRIPLE = 'x86_64-pc-windows-msvc';
/** Where the bin\ exes are put for the installer (tauri.windows.dist.conf.json names them). */
export const STAGE = path.join(TARGET_DEV, 'windows-dist');
/** The console CLI and the brain, as the installer places them. */
export const BIN_EXES = ['bellwether.exe', 'bellwether-brain.exe'];
const TAURI_CLI = path.join(AGENT, 'shell', 'node_modules', '.bin', process.platform === 'win32' ? 'tauri.cmd' : 'tauri');

/** JSON merge patch (RFC 7396), as `tauri build --config` applies an overlay. */
export function mergePatch(base, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out = base !== null && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/**
 * The one overlay this build passes to `tauri build`: the distribution overlay with the
 * Windows one on top, resource paths absolute (they are relative to shell/src-tauri), the
 * hooks file absolute, and no macOS block (its files are the Mac's).
 */
export function windowsOverlay(dir = TAURI_DIR, pubkeyFile = null) {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const overlay = mergePatch(read('tauri.dist.conf.json'), read('tauri.windows.dist.conf.json'));
  delete overlay.bundle.macOS;
  overlay.bundle.resources = Object.fromEntries(Object.entries(overlay.bundle.resources).map(([from, to]) => [path.resolve(dir, from), to]));
  overlay.bundle.icon = overlay.bundle.icon.map((i) => path.resolve(dir, i));
  const nsis = overlay.bundle.windows.nsis;
  nsis.installerHooks = path.resolve(dir, nsis.installerHooks);
  if (pubkeyFile) overlay.plugins.updater.pubkey = fs.readFileSync(pubkeyFile, 'utf8').trim();
  return overlay;
}

function say(line) {
  process.stdout.write(`${line}\n`);
}

function fail(message) {
  process.stderr.write(`build-windows: ${message}\n`);
  process.exit(1);
}

function parse(argv) {
  const o = { xwin: false, debug: false, updaterPubkey: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--xwin') o.xwin = true;
    else if (a === '--debug') o.debug = true;
    else if (a === '--updater-pubkey') o.updaterPubkey = argv[++i] ?? '';
    else if (a === '--sign') fail('signing the Windows build comes later (#17); this builds it unsigned');
    else fail(`unknown option ${JSON.stringify(a)} (see the comment at the top of scripts/build-windows.mjs)`);
  }
  if (o.updaterPubkey !== null && !o.debug) fail('--updater-pubkey is for --debug test builds; a release build trusts the key in tauri.dist.conf.json');
  if (o.updaterPubkey === '' || (o.updaterPubkey && !fs.existsSync(o.updaterPubkey))) fail('--updater-pubkey needs a file (the .pub that `tauri signer generate` writes)');
  if (!o.xwin && process.platform !== 'win32') fail('this builds the Windows installer: run it on Windows, or with --xwin on a Mac');
  return o;
}

function main() {
  const o = parse(process.argv.slice(2));
  if (!fs.existsSync(TAURI_CLI)) fail('the Tauri CLI is missing: run `npm ci --prefix shell` once (it installs @tauri-apps/cli into shell/node_modules)');
  const env = { ...process.env, CARGO_TARGET_DIR: TARGET_DEV };

  // 1. The console CLI and the brain (Bellwether.exe is built again by tauri build below).
  const cargo = ['build', ...(o.debug ? [] : ['--release']), '--locked', '--manifest-path', path.join(TAURI_DIR, 'Cargo.toml'), '-p', 'bellwether-shell', '-p', 'bellwether-brain-exe', '--features', 'bellwether-shell/console-cli'];
  const full = o.xwin ? ['xwin', ...cargo, '--target', TRIPLE] : cargo;
  say(`$ cargo ${full.join(' ')}`);
  execFileSync('cargo', full, { stdio: 'inherit', cwd: AGENT, env });

  // 2. Into the folder the overlay's resources point at.
  const release = path.join(TARGET_DEV, ...(o.xwin ? [TRIPLE] : []), o.debug ? 'debug' : 'release');
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(path.join(STAGE, 'bin'), { recursive: true });
  for (const exe of BIN_EXES) {
    const from = path.join(release, exe);
    if (!fs.existsSync(from)) fail(`${from} is missing after the build`);
    fs.copyFileSync(from, path.join(STAGE, 'bin', exe));
  }

  // 3. The installer.
  const overlayFile = path.join(STAGE, 'tauri.conf.json');
  fs.writeFileSync(overlayFile, JSON.stringify(windowsOverlay(TAURI_DIR, o.updaterPubkey), null, 2));
  const args = ['build', '--bundles', 'nsis', '--config', overlayFile, ...(o.debug ? ['--debug'] : []), ...(o.xwin ? ['--runner', 'cargo-xwin', '--target', TRIPLE] : [])];
  say(`$ tauri ${args.join(' ')}`);
  const build = spawnSync(TAURI_CLI, args, { cwd: TAURI_DIR, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (build.status !== 0) fail(`tauri build failed (exit ${build.status})`);
  const out = path.join(release, 'bundle', 'nsis');
  const installers = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.endsWith('-setup.exe')) : [];
  if (installers.length === 0) fail(`no -setup.exe in ${out}`);
  for (const f of installers) say(`installer (unsigned${o.debug ? ', debug: for testing the updater only' : ''}): ${path.join(out, f)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
