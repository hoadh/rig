#!/usr/bin/env node
/** Tests for rig-init's Python step and the resolver's system-Python discovery (RIG_SYSTEM_PYTHON, Windows user installs). */
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findSystemPython, windowsUserPythons } = require('../../rig-python-venv-resolver.cjs');
const { detectPython, pythonInstallCommand, pythonHint, ensureVenv, pythonSkills, WINGET_PYTHON_ID } = require('../python-setup.cjs');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..', '..');

/** A spawn stub: `ok` decides which commands answer; records every call. */
function fakeSpawn(ok, stdout = '') {
  const calls = [];
  const spawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return ok(cmd, args) ? { status: 0, stdout } : { status: 9009, stdout: '' }; };
  return { spawn, calls };
}

describe('findSystemPython', () => {
  it('tries RIG_SYSTEM_PYTHON first when it is an absolute path', () => {
    const exe = path.resolve('/opt/py/python3');
    const { spawn, calls } = fakeSpawn((cmd) => cmd === exe);
    assert.deepStrictEqual(findSystemPython({ platform: 'linux', spawn, env: { RIG_SYSTEM_PYTHON: exe } }), { cmd: exe, pre: [] });
    assert.strictEqual(calls[0].cmd, exe);
  });
  it('ignores a relative RIG_SYSTEM_PYTHON', () => {
    const { spawn, calls } = fakeSpawn((cmd) => cmd === 'python3');
    assert.deepStrictEqual(findSystemPython({ platform: 'linux', spawn, env: { RIG_SYSTEM_PYTHON: 'python9' } }), { cmd: 'python3', pre: [] });
    assert.ok(!calls.some((c) => c.cmd === 'python9'));
  });
  it('on Windows falls back to per-user installs, newest first, when PATH only has the Store alias', () => {
    const local = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-py-'));
    try {
      for (const v of ['Python311', 'Python312', 'Python39', 'Launcher']) {
        fs.mkdirSync(path.join(local, 'Programs', 'Python', v), { recursive: true });
        if (v !== 'Launcher') fs.writeFileSync(path.join(local, 'Programs', 'Python', v, 'python.exe'), '');
      }
      const env = { LOCALAPPDATA: local };
      assert.deepStrictEqual(windowsUserPythons({ env }).map((p) => path.basename(path.dirname(p))), ['Python312', 'Python311', 'Python39']);
      const want = path.join(local, 'Programs', 'Python', 'Python312', 'python.exe');
      const { spawn, calls } = fakeSpawn((cmd) => cmd === want);
      assert.deepStrictEqual(findSystemPython({ platform: 'win32', spawn, env }), { cmd: want, pre: [] });
      assert.deepStrictEqual(calls.slice(0, 3).map((c) => c.cmd), ['python', 'py', 'python3']);
    } finally {
      fs.rmSync(local, { recursive: true, force: true });
    }
  });
  it('returns null when nothing answers', () => {
    const { spawn } = fakeSpawn(() => false);
    assert.strictEqual(findSystemPython({ platform: 'win32', spawn, env: {} }), null);
  });
});

describe('python-setup', () => {
  it('detectPython resolves the interpreter to an absolute path and version', () => {
    const exe = path.resolve('/usr/bin/python3');
    const { spawn } = fakeSpawn((cmd) => cmd === 'python3', `${exe}\n3.12.10\n`);
    assert.deepStrictEqual(detectPython({ platform: 'linux', spawn, env: {} }), { path: exe, version: '3.12.10' });
  });
  it('offers a winget user-scope install only on Windows with winget', () => {
    const cmd = pythonInstallCommand({ platform: 'win32', wingetAvailable: true });
    assert.strictEqual(cmd[0], 'winget');
    assert.ok(cmd[1].includes(WINGET_PYTHON_ID) && cmd[1].includes('--scope') && cmd[1].includes('user'));
    assert.match(cmd[1][cmd[1].indexOf('--override') + 1], /InstallAllUsers=0 PrependPath=1/);
    assert.strictEqual(pythonInstallCommand({ platform: 'win32', wingetAvailable: false }), null);
    assert.strictEqual(pythonInstallCommand({ platform: 'darwin', wingetAvailable: true }), null);
    assert.match(pythonHint('linux'), /python3-venv/);
  });
  it('ensureVenv runs bin/rig-python with RIG_SYSTEM_PYTHON and reports the import result', () => {
    const { spawn, calls } = fakeSpawn(() => true);
    assert.strictEqual(ensureVenv({ pluginRoot: '/p', pythonPath: '/x/python', spawn, env: { A: '1' } }), true);
    assert.strictEqual(calls[0].cmd, process.execPath);
    assert.deepStrictEqual(calls[0].args, [path.join('/p', 'bin', 'rig-python'), '-c', 'import google.genai']);
    assert.strictEqual(calls[0].opts.env.RIG_SYSTEM_PYTHON, '/x/python');
    assert.strictEqual(calls[0].opts.env.A, '1');
    assert.strictEqual(ensureVenv({ pluginRoot: '/p', spawn: fakeSpawn(() => false).spawn, env: {} }), false);
  });
  it('pythonSkills lists the skills that ship scripts/requirements.txt', () => {
    const skills = pythonSkills({ pluginRoot: PLUGIN_ROOT });
    assert.ok(skills.includes('media'), skills.join(','));
    assert.ok(!skills.includes('browser'));
  });
});
