import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { AGENT_DIR, tempDir } from './helpers.mjs';
import { CONFIG_PATH, PETS, TEST_PORT, cliCmd, readme, runTestCmd, sharingCheckCmd, testConfig } from '../scripts/build-windows-test.mjs';
import { BIN_EXES, mergePatch, windowsOverlay } from '../scripts/build-windows.mjs';

/**
 * Windows plan W1: the test folder the maintainer runs on his PC (scripts/build-windows-test.mjs)
 * and the Windows CI job. The folder never touches the live install: a scratch home, a test
 * port, the demo only. The workflow is read as text, as release.test.mjs reads it.
 */

const read = (...p) => fs.readFileSync(path.join(AGENT_DIR, ...p), 'utf8');

/** One job's text from a workflow (two-space-indented name under `jobs:`). */
function job(text, name) {
  const body = text.slice(text.indexOf('\njobs:\n') + 7);
  const start = body.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `no job ${name}`);
  const rest = body.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe('the Windows test folder (W1, WD12)', () => {
  test('its port is never the live 47417, and config.json is the example on that port', () => {
    assert.notEqual(TEST_PORT, 47417);
    const example = read('config.example.json');
    const cfg = testConfig(example);
    assert.equal(JSON.parse(cfg).port, TEST_PORT);
    const changed = cfg.split('\n').filter((l, i) => l !== example.split('\n')[i]);
    assert.deepEqual(changed, [`  "port": ${TEST_PORT},`], 'only the port line differs');
    assert.throws(() => testConfig('{"nested": {"port": 1}}'), /top-level "port"/);
    // W7-1: the app layout reads the home's config.json, which the setup window may edit.
    assert.deepEqual(CONFIG_PATH, ['home', 'config.json']);
  });

  test('run-test.cmd: CRLF, a scratch home beside it, and only the demo, the sessions or the dump', () => {
    const cmd = runTestCmd();
    assert.ok(cmd.endsWith('\r\n') && !/[^\r]\n/.test(cmd), 'CRLF line endings throughout');
    const lines = cmd.split('\r\n');
    assert.ok(lines.includes('set "BELLWETHER_HOME=%HERE%home"'));
    // W7-1: the app layout, as an install: no checkout, and the config is the home's.
    for (const v of ['BELLWETHER_AGENT_DIR', 'BELLWETHER_CONFIG', 'BELLWETHER_DATA_DIR', 'BELLWETHER_HOOK_TOKEN']) assert.ok(lines.includes(`set "${v}="`), `${v} cleared`);
    // The app logs to its home's logs\ (settings.rs, a custom home).
    assert.ok(lines.includes('set "LOGS=%BELLWETHER_HOME%\\logs"'));
    assert.ok(!lines.some((l) => l.includes('%BELLWETHER_HOME%\\shell')), 'no log at the home\'s top level');
    const runs = lines.filter((l) => l.includes('Bellwether.exe"'));
    assert.equal(runs.length, 3);
    // `--demo` comes first, so whatever is passed after it is the app's flags, never a CLI
    // subcommand (dispatch.rs: a first argument starting with `-` is the app's).
    assert.match(runs[0], /^start "" \/wait "%HERE%Bellwether\.exe" --demo --demo-monitors --heartbeat %\* --quit-after 1800$/);
    // W2: real sessions, the strip with no argument at all (it starts its own brain).
    assert.match(runs[1], /^start "" \/wait "%HERE%Bellwether\.exe"$/);
    assert.match(runs[2], /^start "" \/wait "%HERE%Bellwether\.exe" --dump-desktop "%~f2"$/);
    // --sessions: the token made once, and the hooks as a file for claude --settings,
    // through cli.cmd (the folder's home and config), stopping on a failure.
    const sessions = lines.slice(lines.indexOf(':sessions'), lines.indexOf(':dump'));
    const calls = sessions.filter((l) => l.startsWith('call "'));
    assert.deepEqual(calls, ['call "%HERE%cli.cmd" token init', 'call "%HERE%cli.cmd" hooks print --out "%HERE%hooks.json"']);
    assert.equal(sessions.filter((l) => l === 'if errorlevel 1 exit /b 1').length, 2);
    assert.ok(sessions.some((l) => l.includes('claude --settings "%HERE%hooks.json"')));
    // A failed dump says why (shell.log's --dump-desktop lines) and exits non-zero.
    const dump = lines.slice(lines.indexOf(':dump'));
    assert.ok(dump.includes('set "RC=%ERRORLEVEL%"') && dump.includes('exit /b %RC%') && dump.some((l) => l.startsWith('findstr /c:"--dump-desktop:"')));
    // Each run starts a fresh log; the three before are kept, oldest moved first.
    const demo = lines.slice(0, lines.indexOf(':rotate'));
    assert.ok(demo.indexOf('call :rotate') >= 0 && demo.indexOf('call :rotate') < demo.findIndex((l) => l.includes('--demo --demo-monitors')));
    assert.ok(sessions.indexOf('call :rotate') >= 0 && sessions.indexOf('call :rotate') < sessions.findIndex((l) => l.startsWith('start ')));
    const rotate = lines.slice(lines.indexOf(':rotate'), lines.indexOf(':sessions'));
    const moves = rotate.filter((l) => l.includes(' move /y ')).map((l) => l.match(/shell[\w.-]*\.log/g));
    assert.deepEqual(moves, [
      ['shell.previous-2.log', 'shell.previous-2.log', 'shell.previous-3.log'],
      ['shell.previous.log', 'shell.previous.log', 'shell.previous-2.log'],
      ['shell.log', 'shell.log', 'shell.previous.log'],
    ]);
    assert.equal(rotate.at(-1), 'goto :eof');
    const code = lines.filter((l) => !l.startsWith('rem') && !l.startsWith('echo')).join('\n');
    assert.ok(!/APPDATA|USERPROFILE|\.claude|47417|autostart|install/.test(code), 'nothing of the live install');
    assert.deepEqual(code.match(/hooks [a-z]+/g), ['hooks print'], 'hooks are printed to a file, never installed');
  });

  test('cli.cmd: CRLF, the console CLI with the folder\'s home and config (W2)', () => {
    const cmd = cliCmd();
    assert.ok(cmd.endsWith('\r\n') && !/[^\r]\n/.test(cmd), 'CRLF line endings throughout');
    const lines = cmd.split('\r\n');
    for (const l of ['setlocal', 'set "BELLWETHER_HOME=%HERE%home"', 'set "BELLWETHER_CONFIG="', 'set "BELLWETHER_AGENT_DIR="', 'set "BELLWETHER_DATA_DIR="', 'set "BELLWETHER_HOOK_TOKEN="', '"%HERE%bin\\bellwether.exe" %*', 'exit /b %ERRORLEVEL%']) {
      assert.ok(lines.includes(l), l);
    }
    assert.ok(!/APPDATA|USERPROFILE|\.claude|47417/.test(lines.filter((l) => !l.startsWith('rem')).join('\n')));
  });

  test('sharing-check.cmd: CRLF, read-only, and names programs as the config spells them (W5)', () => {
    const cmd = sharingCheckCmd();
    assert.ok(cmd.endsWith('\r\n') && !/[^\r]\n/.test(cmd), 'CRLF line endings throughout');
    assert.ok(!cmd.includes('%'), 'no % for cmd to expand');
    const ps = cmd.split('\r\n').find((l) => l.startsWith('powershell -NoProfile -Command "'));
    assert.ok(ps && ps.endsWith('"') && (ps.match(/"/g) || []).length === 2, 'one quoted PowerShell command');
    assert.match(ps, /\$_\.ProcessName \+ '\.exe'/, 'names with .exe, as privacy.sharingProcesses.win32 has them');
    assert.ok(!/Stop-Process|Remove-|Set-|New-Item|Out-File|>/.test(ps), 'it changes nothing');
    assert.match(readme(), /sharing-check\.cmd/);
  });

  test('the README says what it never touches and how to clean up', () => {
    const r = readme();
    assert.match(r, /never reads\r\nor writes %APPDATA%\\Bellwether or %USERPROFILE%\\\.claude, never uses port 47417/);
    assert.ok(r.includes(`%LOCALAPPDATA%\\local.bellwether.p${TEST_PORT}`), 'WebView2 folder named after the per-port identifier (lib.rs single_instance_id)');
  });

  test('it carries Bellwether\'s own pets, the ones the brain bundles', () => {
    const pets = read('crates', 'brain', 'src', 'pets.rs');
    const bundled = /pub const BUNDLED: \[&str; \d+\] = \[([^\]]*)\]/.exec(pets)[1].match(/"([^"]+)"/g).map((s) => s.slice(1, -1));
    assert.deepEqual(PETS, bundled);
  });

  test('the test-build feature is only ever turned on by this script', () => {
    const cargo = read('shell', 'src-tauri', 'Cargo.toml');
    assert.match(cargo, /^test-build = \[\]$/m);
    for (const f of ['scripts/build-app.mjs', 'scripts/build-windows.mjs', 'scripts/release.mjs', '.github/workflows/release.yml', 'shell/src-tauri/tauri.conf.json', 'shell/src-tauri/tauri.dist.conf.json', 'shell/src-tauri/tauri.windows.dist.conf.json', 'package.json']) {
      assert.ok(!read(f).includes('test-build'), f);
    }
    assert.ok(read('scripts', 'build-windows-test.mjs').includes("'--features', 'bellwether-shell/test-build,bellwether-shell/console-cli,bellwether-brain-exe/test-build'"));
    // The brain exe (W8) only passes the feature on to the shell's library.
    assert.match(read('shell', 'src-tauri', 'brain-exe', 'Cargo.toml'), /^test-build = \["bellwether-shell\/test-build"\]$/m);
    // The console CLI (W2, WD7) is only built with its feature, so macOS builds are unchanged.
    assert.match(cargo, /\[\[bin\]\]\nname = "bellwether"\npath = "src\/bin\/bellwether\.rs"\nrequired-features = \["console-cli"\]/);
    assert.match(cargo, /^default-run = "bellwether-shell"$/m);
  });
});

describe('the Windows CI job (W1)', () => {
  const ci = read('.github', 'workflows', 'ci.yml');
  const win = job(ci, 'windows');

  test('runs on the pinned windows-2025 image, with no secret and no environment', () => {
    assert.match(win, /^ {4}runs-on: windows-2025$/m);
    assert.ok(!/secrets\.|environment:/.test(win));
  });

  test('checks the whole workspace and runs npm run test:cargo, LF checkout first', () => {
    const steps = win.split('\n');
    const at = (re) => steps.findIndex((l) => re.test(l));
    assert.ok(at(/core\.autocrlf false/) >= 0 && at(/core\.autocrlf false/) < at(/actions\/checkout@/), 'LF line endings before the checkout');
    assert.ok(at(/cargo check --locked --manifest-path shell\/src-tauri\/Cargo\.toml --workspace --all-targets/) >= 0);
    assert.ok(at(/run: npm run test:cargo/) >= 0);
    assert.ok(at(/node scripts\/build-windows-test\.mjs$/) >= 0);
    // W2: conformance, the black-box hook suite, the console CLI's exit codes and refusals.
    assert.ok(at(/run: npm run test:cargo -- --no-fail-fast --features bellwether-shell\/conformance$/) >= 0);
    assert.ok(at(/node --import \.\/test\/setup\.mjs --test .*test\/hook-route-blackbox\.test\.mjs$/) >= 0);
    assert.match(win, /cli\.cmd hooks install --write 2>&1"\n\s+if \(\$LASTEXITCODE -ne 3 /);
    assert.match(win, /name: bellwether-windows-test\n/);
  });

  test('the smoke run says when it is skipped, never passes silently', () => {
    assert.match(win, /::warning title=Windows smoke run skipped::/);
    assert.match(win, /--quit-after reached/);
    assert.match(win, /timeout-minutes: 3/);
  });
});

describe('Windows exe names (W1-11)', () => {
  // Windows' installer detection asks for elevation (os error 740) before running an exe
  // whose name contains one of these words, and every cargo test target is an exe there.
  const banned = /install|setup|update|patch/i;
  test('no cargo test target, binary or package is named with install, setup, update or patch', () => {
    const names = [];
    for (const dir of ['crates/core/tests', 'crates/brain/tests', 'shell/src-tauri/tests']) {
      for (const f of fs.readdirSync(path.join(AGENT_DIR, dir))) if (f.endsWith('.rs')) names.push(`${dir}/${f}`.replace(/\.rs$/, '').split('/').pop());
    }
    assert.ok(names.includes('hook_vectors'), names.join(', '));
    for (const toml of ['crates/core/Cargo.toml', 'crates/brain/Cargo.toml', 'shell/src-tauri/Cargo.toml', 'shell/src-tauri/brain-exe/Cargo.toml']) {
      const t = read(...toml.split('/'));
      for (const m of t.matchAll(/^name = "([^"]+)"/gm)) names.push(m[1]);
    }
    const bad = names.filter((n) => banned.test(n));
    assert.deepEqual(bad, [], 'rename these (Windows plan, deviation W1-11)');
  });
});

describe('the Windows installer (W8)', () => {
  const overlay = windowsOverlay();
  const hooks = read('shell', 'src-tauri', 'windows', 'nsis-hooks.nsh');
  /** One macro's body from the hooks file. */
  const macro = (name) => {
    const at = hooks.indexOf(`!macro ${name}\n`);
    assert.ok(at >= 0, `no ${name}`);
    return hooks.slice(at, hooks.indexOf('!macroend', at));
  };

  test('the overlay is merged as tauri build --config merges it', () => {
    assert.deepEqual(mergePatch({ a: { b: 1, c: 2 }, d: [1] }, { a: { c: null, e: 3 }, d: [2] }), { a: { b: 1, e: 3 }, d: [2] });
  });

  test('a per-user NSIS installer of the permanent app, with its pets and both bin\\ exes', () => {
    assert.equal(overlay.identifier, 'com.fanzootechnology.bellwether');
    assert.equal(overlay.mainBinaryName, 'Bellwether');
    assert.deepEqual(overlay.bundle.targets, ['nsis']);
    assert.equal(overlay.bundle.windows.nsis.installMode, 'currentUser', 'no administrator');
    assert.equal(overlay.bundle.macOS, undefined);
    assert.ok(overlay.bundle.icon[0].endsWith('icon.ico'));
    const targets = Object.values(overlay.bundle.resources).sort();
    const want = [...PETS.map((p) => `pets/${p}/animations.xml`), ...BIN_EXES.map((e) => `bin/${e}`)].sort();
    assert.deepEqual(targets, want);
    for (const from of Object.keys(overlay.bundle.resources)) assert.ok(path.isAbsolute(from), from);
    assert.ok(fs.existsSync(overlay.bundle.windows.nsis.installerHooks));
    // The updater feed and key come from the distribution overlay, unchanged; Windows adds
    // only its install mode (a progress window, no questions).
    assert.deepEqual(overlay.plugins.updater, { ...JSON.parse(read('shell', 'src-tauri', 'tauri.dist.conf.json')).plugins.updater, windows: { installMode: 'passive' } });
  });

  test('a debug test installer can trust a throwaway updater key; a release build only the real one', () => {
    const dir = tempDir();
    const pub = path.join(dir, 'throwaway.key.pub');
    fs.writeFileSync(pub, 'dGhyb3dhd2F5\n');
    assert.equal(windowsOverlay(undefined, pub).plugins.updater.pubkey, 'dGhyb3dhd2F5');
    assert.equal(windowsOverlay().plugins.updater.pubkey, JSON.parse(read('shell', 'src-tauri', 'tauri.dist.conf.json')).plugins.updater.pubkey);
    const r = spawnSync(process.execPath, [path.join(AGENT_DIR, 'scripts', 'build-windows.mjs'), '--updater-pubkey', pub], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /--updater-pubkey is for --debug test builds/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('installing moves a running brain or CLI aside rather than failing on its file', () => {
    const pre = macro('NSIS_HOOK_PREINSTALL');
    for (const exe of BIN_EXES) {
      assert.ok(pre.includes(`Delete "$INSTDIR\\bin\\${exe}.old"`), exe);
      assert.ok(pre.includes(`Rename "$INSTDIR\\bin\\${exe}" "$INSTDIR\\bin\\${exe}.old"`), exe);
    }
  });

  test('an install that stops after that (Cancel on "Bellwether is running") puts the old exes back', () => {
    // Tauri checks for a running Bellwether.exe after NSIS_HOOK_PREINSTALL; Abort there
    // calls .onInstFailed.
    const hooks = read('shell', 'src-tauri', 'windows', 'nsis-hooks.nsh');
    const failed = hooks.split('Function .onInstFailed\n')[1]?.split('FunctionEnd')[0] ?? '';
    for (const exe of BIN_EXES) {
      assert.ok(failed.includes(`\${IfNot} \${FileExists} "$INSTDIR\\bin\\${exe}"\n    Rename "$INSTDIR\\bin\\${exe}.old" "$INSTDIR\\bin\\${exe}"`), exe);
    }
  });

  test('uninstalling (never an update) removes the hooks first, then start at login, then PATH', () => {
    const un = macro('NSIS_HOOK_PREUNINSTALL');
    assert.match(un, /\$\{If\} \$UpdateMode <> 1\n/);
    const steps = ['reinstall save', 'hooks uninstall --write', 'autostart uninstall --write', 'path uninstall --write'].map((c) => un.indexOf(`'"$INSTDIR\\bin\\bellwether.exe" ${c}'`));
    assert.ok(steps.every((i) => i > 0), JSON.stringify(steps));
    assert.ok(steps.every((i, k) => k === 0 || i > steps[k - 1]), 'the note first, then hooks, start at login, PATH');
    assert.match(macro('NSIS_HOOK_POSTUNINSTALL'), /\$\{If\} \$UpdateMode <> 1\n/);
  });

  test('an upgrade by hand that uninstalls first, or an uninstall that stops halfway, puts back what was taken', () => {
    const post = macro('NSIS_HOOK_POSTINSTALL');
    assert.match(post, /\$\{If\} \$UpdateMode <> 1\n\s+nsExec::ExecToLog '"\$INSTDIR\\bin\\bellwether\.exe" reinstall restore'/);
    const hooks = read('shell', 'src-tauri', 'windows', 'nsis-hooks.nsh');
    const failed = hooks.split('Function un.onUninstFailed\n')[1]?.split('FunctionEnd')[0] ?? '';
    assert.ok(failed.includes(`nsExec::ExecToLog '"$INSTDIR\\bin\\bellwether.exe" reinstall restore'`));
  });

  test('the brain exe is "Bellwether brain" in Task Manager, with no window', () => {
    const build = read('shell', 'src-tauri', 'brain-exe', 'build.rs');
    assert.match(build, /res\.set\("FileDescription", "Bellwether brain"\)/);
    assert.match(read('shell', 'src-tauri', 'brain-exe', 'src', 'main.rs'), /windows_subsystem = "windows"/);
    assert.match(read('shell', 'src-tauri', 'brain-exe', 'Cargo.toml'), /\[\[bin\]\]\nname = "bellwether-brain"\n/);
  });

  test('the brain exe links the C runtime statically, as tauri-build does for the app', () => {
    // tauri-build's empty msvcrt.lib reaches this package's link search path; without
    // these flags the brain exe links with no C runtime (LNK2001 memmove, strlen, ...).
    const build = read('shell', 'src-tauri', 'brain-exe', 'build.rs');
    assert.match(build, /CARGO_CFG_TARGET_ENV"\)\.as_deref\(\) == Ok\("msvc"\)/);
    for (const lib of ['msvcrt.lib', 'vcruntime.lib', 'libucrt.lib']) assert.ok(build.includes(`"${lib}",`), `/NODEFAULTLIB:${lib}`);
    assert.ok(build.includes('for lib in ["libcmt.lib", "libvcruntime.lib", "ucrt.lib"]'));
    assert.ok(build.includes('println!("cargo:rustc-link-arg=/DEFAULTLIB:{lib}")'));
  });

  test('CI builds it, installs and uninstalls it silently, and uploads it', () => {
    const win = job(read('.github', 'workflows', 'ci.yml'), 'windows');
    assert.match(win, /run: node scripts\/build-windows\.mjs\n/);
    assert.match(win, /-ArgumentList "\/S" -PassThru -Wait/);
    assert.match(win, /FileDescription/);
    // The uninstaller's own steps are checked: start at login and PATH set up first, gone after.
    const step = win.split('name: Install and uninstall the installer silently')[1].split('\n      - ')[0];
    const order = ['autostart install --write', 'path install --write', '-FilePath "$dir\\uninstall.exe"', "Run value '$name' is still there", 'still on the user\'s PATH after the uninstall'].map((t) => step.indexOf(t));
    assert.ok(order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])), JSON.stringify(order));
    assert.doesNotMatch(step, /hooks install/, 'never the runner\'s own settings.json');
    // And an install soon after puts them back from the uninstall's note (an upgrade by hand).
    const again = ['the uninstall left no reinstall.json', 'second install exited', "didn't put the brain's Run value back", "didn't put bin\\ back on PATH", 'reinstall.json is still there'].map((t) => step.indexOf(t));
    assert.ok(again.every((i, k) => i > order.at(-1) && (k === 0 || i > again[k - 1])), JSON.stringify(again));
    assert.match(win, /name: bellwether-windows-installer\n/);
  });
});
