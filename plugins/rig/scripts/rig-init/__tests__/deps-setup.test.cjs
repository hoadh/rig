#!/usr/bin/env node
/** Tests for rig-init --deps orchestration (deps-setup.cjs): questions, step order, exit codes 0/1/3, report. */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { runDepsSetup, npmGlobalBin, EXIT_PARTIAL } = require('../deps-setup.cjs');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..', '..');

/** Fakes for every collaborator; `opts` picks the scenario. Records the order of steps. */
function scenario({ python = { path: '/py/python3', version: '3.12.10' }, winget = true, pythonAfterInstall = null, installer = 0, skills = 'installed', venv = true, npmOnPath = true, answers = [true, true] } = {}) {
  const steps = [];
  const asked = [];
  const out = [];
  let detectCalls = 0;
  const fakes = {
    pluginRoot: PLUGIN_ROOT, home: '/h', env: {}, platform: 'win32',
    stdout: (s) => out.push(s),
    ask: async (q) => { asked.push(q); return answers[asked.length - 1] ?? false; },
    runInstaller: ({ env }) => { steps.push(['installer', env]); return installer; },
    python: {
      detectPython: () => { detectCalls += 1; return detectCalls === 1 ? python : pythonAfterInstall; },
      hasWinget: () => winget,
      pythonInstallCommand: ({ platform, wingetAvailable }) => (platform === 'win32' && wingetAvailable ? ['winget', ['install', 'Python.Python.3.12']] : null),
      pythonHint: () => 'install Python',
      pythonSkills: () => ['media', 'ui-design'],
      ensureVenv: ({ pythonPath }) => { steps.push(['venv', pythonPath]); return venv; },
    },
    skillDeps: {
      SKILLS: [{ name: 'browser' }, { name: 'mcp' }],
      depsRoot: () => '/h/.claude/rig/deps',
      isCachedPluginCopy: () => true,
      install: () => { steps.push(['skills']); if (Array.isArray(skills)) return skills; return skills === 'installed' ? [{ name: 'browser', status: 'installed', link: 'linked' }, { name: 'mcp', status: 'ok', link: 'ok' }] : [{ name: 'browser', status: 'failed', detail: 'npm ci failed' }, { name: 'mcp', status: 'ok', link: 'realDir', detail: '/p/mcp/node_modules' }]; },
    },
    npmBin: () => ({ bin: 'C:\\Users\\u\\AppData\\Roaming\\npm', onPath: npmOnPath }),
    spawn: (cmd, args) => { steps.push(['winget', cmd, args]); return { status: 0 }; },
  };
  return { fakes, steps, asked, out: () => out.join('\n') };
}

describe('runDepsSetup', () => {
  it('asks once, runs installer, skill deps, venv in order, and exits 0', async () => {
    const s = scenario();
    assert.strictEqual(await runDepsSetup(s.fakes), 0);
    assert.deepStrictEqual(s.asked, ['Install the dependencies?']);
    assert.deepStrictEqual(s.steps.map((x) => x[0]), ['installer', 'skills', 'venv']);
    assert.strictEqual(s.steps[2][1], '/py/python3');
    assert.match(s.out(), /\[OK\] Rig Python venv/);
    assert.match(s.out(), /Done\./);
  });
  it('declining changes nothing', async () => {
    const s = scenario({ answers: [false] });
    assert.strictEqual(await runDepsSetup(s.fakes), 0);
    assert.deepStrictEqual(s.steps, []);
    assert.match(s.out(), /Cancelled, nothing changed/);
  });
  it('no Python on Windows with winget: a second question; yes installs and builds the venv with the new Python', async () => {
    const s = scenario({ python: null, pythonAfterInstall: { path: 'C:\\Py312\\python.exe', version: '3.12.10' } });
    assert.strictEqual(await runDepsSetup(s.fakes), 0);
    assert.strictEqual(s.asked.length, 2);
    assert.match(s.asked[1], /Install Python 3\.12 for this user/);
    assert.deepStrictEqual(s.steps.map((x) => x[0]), ['installer', 'winget', 'skills', 'venv']);
    assert.strictEqual(s.steps[3][1], 'C:\\Py312\\python.exe');
  });
  it('declining Python: no winget, no venv, exit 3 naming the Python skills', async () => {
    const s = scenario({ python: null, answers: [true, false] });
    assert.strictEqual(await runDepsSetup(s.fakes), EXIT_PARTIAL);
    assert.ok(!s.steps.some((x) => x[0] === 'winget' || x[0] === 'venv'));
    assert.match(s.out(), /\[X\]\s+Python 3 not found: media, ui-design unavailable/);
  });
  it('no winget: no Python question, a hint instead', async () => {
    const s = scenario({ python: null, winget: false });
    assert.strictEqual(await runDepsSetup(s.fakes), EXIT_PARTIAL);
    assert.deepStrictEqual(s.asked, ['Install the dependencies?']);
  });
  it('a failed skill install is partial (3), a stray real node_modules is a warning; npm prefix off PATH is a warning only', async () => {
    const s = scenario({ skills: 'failed', npmOnPath: false });
    assert.strictEqual(await runDepsSetup(s.fakes), EXIT_PARTIAL);
    assert.match(s.out(), /\[X\]\s+browser npm deps: npm ci failed/);
    assert.match(s.out(), /\[~\]\s+mcp: \/p\/mcp\/node_modules is a real folder/);
    assert.match(s.out(), /not on PATH/);
    const w = scenario({ npmOnPath: false });
    assert.strictEqual(await runDepsSetup(w.fakes), 0, 'PATH warning alone keeps exit 0');
  });
  it('installer exit 1 is an error; exit 2 (optional package failed) is partial; both still run the other steps', async () => {
    const e = scenario({ installer: 1 });
    assert.strictEqual(await runDepsSetup(e.fakes), 1);
    assert.deepStrictEqual(e.steps.map((x) => x[0]), ['installer', 'skills', 'venv']);
    assert.doesNotMatch(e.out(), /Installer details/, 'no summary file: no pointer to it');
    const p = scenario({ installer: 2 });
    assert.strictEqual(await runDepsSetup(p.fakes), EXIT_PARTIAL);
  });
  it('deps that cannot be linked (root outside the plugin cache, link error) are partial, not OK', async () => {
    const s = scenario({ skills: [{ name: 'browser', status: 'installed', link: 'skipped' }, { name: 'mcp', status: 'ok', link: 'error', detail: 'EPERM' }] });
    assert.strictEqual(await runDepsSetup(s.fakes), EXIT_PARTIAL);
    assert.match(s.out(), /\[X\]\s+browser: deps installed in .*not a Claude Code plugin cache copy/);
    assert.match(s.out(), /\[X\]\s+mcp: could not link the shared deps \(EPERM\)/);
  });
  it('a winget that cannot start is reported with its error', async () => {
    const s = scenario({ python: null, answers: [true, true] });
    s.fakes.spawn = () => ({ status: null, error: new Error('spawn winget ENOENT') });
    assert.strictEqual(await runDepsSetup(s.fakes), EXIT_PARTIAL);
    assert.match(s.out(), /Python install \(spawn winget ENOENT\)/);
  });
  it('a failed venv build is partial', async () => {
    const s = scenario({ venv: false });
    assert.strictEqual(await runDepsSetup(s.fakes), EXIT_PARTIAL);
  });
});

describe('npmGlobalBin', () => {
  it('Windows: the prefix itself, compared case-insensitively against PATH', () => {
    const spawn = (cmd, opts) => { assert.strictEqual(cmd, 'npm config get prefix'); assert.strictEqual(opts.shell, true); return { status: 0, stdout: 'C:\\Users\\u\\AppData\\Roaming\\npm\r\n' }; };
    assert.deepStrictEqual(npmGlobalBin({ spawn, platform: 'win32', env: { Path: 'C:\\Windows;c:\\users\\u\\appdata\\roaming\\npm\\' } }), { bin: 'C:\\Users\\u\\AppData\\Roaming\\npm', onPath: true });
    assert.strictEqual(npmGlobalBin({ spawn, platform: 'win32', env: { Path: 'C:\\Windows' } }).onPath, false);
  });
  it('POSIX: <prefix>/bin', () => {
    const spawn = () => ({ status: 0, stdout: '/usr/local\n' });
    assert.deepStrictEqual(npmGlobalBin({ spawn, platform: 'linux', env: { PATH: '/usr/bin:/usr/local/bin' } }), { bin: '/usr/local/bin', onPath: true });
  });
});
