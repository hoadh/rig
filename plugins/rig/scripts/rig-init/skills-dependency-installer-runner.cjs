'use strict';
/**
 * `rig-init --deps`: runs the skills' own installer (skills/install.sh, skills/install.ps1 on Windows). For a plugin
 * install it covers system packages (ffmpeg, imagemagick) and global npm tools (pnpm, repomix); skill npm deps and the
 * Python venv are done by rig-init itself (scripts/skill-npm-deps.cjs, rig-init/python-setup.cjs).
 *
 * rig-init has already asked the user (terminal consent gate + y/N), so the installer gets `-Y` / `--yes` and does not
 * ask again. NON_INTERACTIVE is removed from its environment: only rig-init's own question decides. No `--with-sudo`:
 * the installer never uses sudo unless the user runs it themselves with that flag.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

/** The command that runs the installer for a platform (Windows: install.ps1 via PowerShell; install.sh exits on msys/cygwin). */
function installerCommand(platform, skillsDir) {
  if (platform === 'win32') return { cmd: 'powershell', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(skillsDir, 'install.ps1'), '-Y'] };
  return { cmd: 'bash', args: [path.join(skillsDir, 'install.sh'), '--yes'] };
}

/** @returns {number} the installer's exit status; throws when it cannot be started */
function runSkillsInstaller({ pluginRoot, platform = process.platform, run = spawnSync, env = process.env }) {
  const skillsDir = path.join(pluginRoot, 'skills');
  const { cmd, args } = installerCommand(platform, skillsDir);
  const script = args.find((a) => /install\.(ps1|sh)$/.test(a));
  if (!fs.existsSync(script)) throw new Error(`installer not found: ${script}`);
  const childEnv = { ...env };
  delete childEnv.NON_INTERACTIVE;
  const res = run(cmd, args, { cwd: skillsDir, stdio: 'inherit', env: childEnv });
  if (res.error) throw new Error(`could not start ${cmd}: ${res.error.message}`);
  return res.status === null ? 1 : res.status;
}

module.exports = { installerCommand, runSkillsInstaller };
