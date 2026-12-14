'use strict';
/**
 * `rig-init --deps`: everything the skills need, in one run behind rig-init's terminal consent gate.
 *   1. y/N for the whole run (what it installs and what it will still ask is shown first);
 *   2. no Python and Windows with winget: a second y/N for a per-user Python 3.12 install;
 *   3. the skills installer with -Y (system packages, global npm tools);
 *   4. skill npm deps into ~/.claude/rig/deps, linked into this plugin copy (scripts/skill-npm-deps.cjs);
 *   5. the Rig Python venv through rig-python (python-setup.cjs);
 *   6. one report.
 * Exit: 0 done (warnings such as "npm prefix not on PATH" do not count), 1 error (installer exit 1, a step threw),
 * 3 partial (Python or skill npm deps missing, or the installer could not install an optional package).
 * Every collaborator is injectable so tests drive it without npm, winget or a network.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const pythonSetup = require('./python-setup.cjs');
const skillNpmDeps = require('../skill-npm-deps.cjs');

const EXIT_PARTIAL = 3;

/** The npm global bin dir, and whether this process has it on PATH. */
function npmGlobalBin({ spawn = spawnSync, platform = process.platform, env = process.env } = {}) {
  const res = platform === 'win32'
    ? spawn('npm config get prefix', { encoding: 'utf8', shell: true })
    : spawn('npm', ['config', 'get', 'prefix'], { encoding: 'utf8' });
  const prefix = !res.error && res.status === 0 ? String(res.stdout).trim() : '';
  if (!prefix) return null;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const bin = platform === 'win32' ? prefix : p.join(prefix, 'bin');
  const norm = (x) => p.resolve(x).replace(/[\\/]+$/, '');
  const same = (a, b) => (platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b));
  const pathVar = env.PATH || env.Path || '';
  const onPath = pathVar.split(p.delimiter).filter(Boolean).some((x) => same(x, bin));
  return { bin, onPath };
}

function pathFixHint(bin, platform) {
  return platform === 'win32'
    ? `add ${bin} to your user PATH (Settings > System > About > Advanced system settings > Environment Variables > User variables > Path > New), then open a new terminal`
    : `add it to your shell profile: export PATH="$PATH:${bin}", then open a new terminal`;
}

async function runDepsSetup({
  pluginRoot, home = os.homedir(), env = process.env, platform = process.platform, stdout, ask, runInstaller,
  python = pythonSetup, skillDeps = skillNpmDeps, npmBin = npmGlobalBin, spawn = spawnSync, fsImpl = fs,
}) {
  const py = python.detectPython({ platform, env });
  const installCmd = py ? null : python.pythonInstallCommand({ platform, wingetAvailable: platform === 'win32' && python.hasWinget({}) });
  const isPlugin = skillDeps.isCachedPluginCopy(pluginRoot, { home, env });

  stdout([
    'This installs what the skills need:',
    '  - system packages ffmpeg and imagemagick, and the global npm tools pnpm and repomix (skills installer, no sudo);',
    `  - npm dependencies of ${skillDeps.SKILLS.map((s) => s.name).join(', ')} from their lockfiles into ${skillDeps.depsRoot(home)} (install scripts off; only puppeteer's browser download runs)${isPlugin ? ', linked into this plugin copy so they survive updates' : ''};`,
    `  - the Rig Python venv (~/.claude/rig/venv) for ${python.pythonSkills({ pluginRoot }).join(', ') || 'the Python skills'}.`,
    py ? `Python: ${py.path} (${py.version}).` : installCmd ? 'No Python 3 found: you will be asked whether to install Python 3.12 for this user with winget.' : `No Python 3 found: the Python skills stay unavailable until you ${python.pythonHint(platform)}.`,
  ].join('\n'));
  if (!(await ask('Install the dependencies?'))) { stdout('Cancelled, nothing changed.'); return 0; }

  let installPython = false;
  if (installCmd) installPython = await ask(`Install Python 3.12 for this user (${installCmd[0]} ${installCmd[1].join(' ')})?`);

  const report = { ok: [], warn: [], failed: [] };
  let exit = 0;
  const partial = () => { if (exit === 0) exit = EXIT_PARTIAL; };

  // 1. System packages and global npm tools
  stdout('\n== System packages and global npm tools ==');
  const status = runInstaller({ pluginRoot, env });
  if (status === 0) report.ok.push('system packages and global npm tools');
  else if (status === 2) { report.failed.push('some optional system packages or npm tools (see the installer report above)'); partial(); } else { report.failed.push(`skills installer (exit ${status})`); exit = 1; }

  // 2. Python, when asked for
  let pythonPath = py && py.path;
  if (installPython) {
    stdout('\n== Python 3.12 (winget, user scope) ==');
    const res = spawn(installCmd[0], installCmd[1], { stdio: 'inherit' });
    const found = python.detectPython({ platform, env });
    if (found) { pythonPath = found.path; report.ok.push(`Python ${found.version} (${found.path})`); } else report.failed.push(`Python install (${res.error ? res.error.message : `winget exit ${res.status === null ? 'signal' : res.status}`})`);
  }

  // 3. Skill npm deps
  stdout('\n== Skill npm dependencies ==');
  for (const r of skillDeps.install({ pluginRoot, home, env, log: stdout })) {
    if (r.status === 'failed') { report.failed.push(`${r.name} npm deps: ${r.detail}`); partial(); continue; }
    report.ok.push(`${r.name} npm deps (${r.status === 'installed' ? 'installed' : 'already installed'})`);
    if (r.link === 'skipped') { report.failed.push(`${r.name}: deps installed in ${skillDeps.depsRoot(home)}, but ${pluginRoot} is not a Claude Code plugin cache copy, so it is not linked; run \`npm ci\` in that skill's folder yourself`); partial(); }
    if (r.link === 'error') { report.failed.push(`${r.name}: could not link the shared deps (${r.detail})`); partial(); }
    if (r.link === 'realDir') report.warn.push(`${r.name}: ${r.detail} is a real folder from an older install; delete it and start a new session so the shared deps get linked`);
  }

  // 4. Python venv
  if (pythonPath) {
    stdout('\n== Rig Python venv (first build can take a few minutes) ==');
    if (python.ensureVenv({ pluginRoot, pythonPath, env })) report.ok.push('Rig Python venv (~/.claude/rig/venv)');
    else { report.failed.push('Rig Python venv: the build or `import google.genai` failed (see above)'); partial(); }
  } else {
    report.failed.push(`Python 3 not found: ${python.pythonSkills({ pluginRoot }).join(', ')} unavailable; ${python.pythonHint(platform)}`);
    partial();
  }

  // 5. npm global bin on PATH (pnpm, repomix)
  const bin = npmBin({ platform, env });
  if (bin && !bin.onPath) report.warn.push(`pnpm and repomix are in ${bin.bin}, which is not on PATH: ${pathFixHint(bin.bin, platform)}`);

  stdout('\n== Summary ==');
  for (const s of report.ok) stdout(`  [OK] ${s}`);
  for (const s of report.warn) stdout(`  [~]  ${s}`);
  for (const s of report.failed) stdout(`  [X]  ${s}`);
  const summary = path.join(home, '.claude', 'rig', 'install', '.install-error-summary.json');
  if (status !== 0 && fsImpl.existsSync(summary)) stdout(`Installer details: ${summary}`);
  stdout(exit === 0 ? 'Done. Start a new Claude Code session to use the skills.' : exit === EXIT_PARTIAL ? 'Partly done (exit 3): fix the [X] items and run rig-init --deps again.' : 'Failed (exit 1): see the errors above.');
  return exit;
}

module.exports = { runDepsSetup, npmGlobalBin, EXIT_PARTIAL };
