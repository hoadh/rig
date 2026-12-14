'use strict';
/**
 * `rig-init --deps`, Python part: find a system Python, offer a winget install on Windows when there is none, and build
 * the Rig venv through `bin/rig-python` (ONE venv for a plugin install: ~/.claude/rig/venv, see
 * scripts/rig-python-venv-resolver.cjs). The question is asked by the caller (cli.cjs) after its terminal consent gate;
 * nothing here asks or skips a question.
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { findSystemPython } = require('../rig-python-venv-resolver.cjs');

const WINGET_PYTHON_ID = 'Python.Python.3.12';
// python.org (burn) installer switches: per-user, on PATH, with the py launcher for this user.
const WINGET_PYTHON_OVERRIDE = '/quiet InstallAllUsers=0 PrependPath=1 Include_launcher=1 InstallLauncherAllUsers=0';

/**
 * The system Python rig-python would build with, as an absolute path when it can be resolved.
 * @returns {{ path: string, version: string } | null}
 */
function detectPython({ platform = process.platform, spawn = spawnSync, env = process.env } = {}) {
  const found = findSystemPython({ platform, spawn, env });
  if (!found) return null;
  const res = spawn(found.cmd, [...found.pre, '-c', 'import sys; print(sys.executable); print(sys.version.split()[0])'], { encoding: 'utf8' });
  if (res.error || res.status !== 0) return null;
  const [exe, version] = String(res.stdout).trim().split(/\r?\n/);
  return exe && path.isAbsolute(exe) ? { path: exe, version: version || 'unknown' } : null;
}

/** True when winget answers. */
function hasWinget({ spawn = spawnSync } = {}) {
  const res = spawn('winget', ['--version'], { stdio: 'ignore' });
  return !res.error && res.status === 0;
}

/** The winget command that installs Python for this user, or null where rig-init does not offer an install. */
function pythonInstallCommand({ platform = process.platform, wingetAvailable }) {
  if (platform !== 'win32' || !wingetAvailable) return null;
  return ['winget', ['install', '-e', '--id', WINGET_PYTHON_ID, '--scope', 'user', '--silent',
    '--accept-package-agreements', '--accept-source-agreements', '--override', WINGET_PYTHON_OVERRIDE]];
}

/** Where to get Python when rig-init cannot install it. */
function pythonHint(platform = process.platform) {
  if (platform === 'win32') return `install Python 3.12 (winget install -e --id ${WINGET_PYTHON_ID}, or https://www.python.org/downloads/), then rerun rig-init --deps`;
  if (platform === 'darwin') return 'install Python 3 (brew install python), then rerun rig-init --deps';
  return 'install Python 3 with venv support (e.g. sudo apt-get install python3 python3-venv), then rerun rig-init --deps';
}

/**
 * Build (first time) and check the Rig venv: `rig-python -c "import google.genai"` builds it on first use, so one call
 * builds and verifies. RIG_SYSTEM_PYTHON points the build at the Python found or just installed, which a running
 * process may not see on PATH yet.
 * @returns {boolean} true when the venv imports google.genai
 */
function ensureVenv({ pluginRoot, pythonPath, spawn = spawnSync, env = process.env }) {
  const childEnv = { ...env };
  if (pythonPath) childEnv.RIG_SYSTEM_PYTHON = pythonPath;
  const res = spawn(process.execPath, [path.join(pluginRoot, 'bin', 'rig-python'), '-c', 'import google.genai'], { stdio: 'inherit', env: childEnv });
  return !res.error && res.status === 0;
}

/** Skills that need the Python venv (they ship scripts/requirements.txt). */
function pythonSkills({ pluginRoot, fsImpl = require('fs') }) {
  const skills = path.join(pluginRoot, 'skills');
  let names;
  try { names = fsImpl.readdirSync(skills); } catch { return []; }
  return names.filter((n) => fsImpl.existsSync(path.join(skills, n, 'scripts', 'requirements.txt'))).sort();
}

module.exports = { detectPython, hasWinget, pythonInstallCommand, pythonHint, ensureVenv, pythonSkills, WINGET_PYTHON_ID, WINGET_PYTHON_OVERRIDE };
