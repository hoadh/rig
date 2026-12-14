'use strict';
/**
 * npm dependencies of the skills that need them (browser, mcp, markdown-viewer), kept OUTSIDE the plugin dir so they
 * survive plugin updates:
 *
 *   ~/.claude/rig/deps/<skill>/<hash>/{package.json, package-lock.json, node_modules/, .rig-ready}
 *   <plugin cache copy>/<skill dir>/node_modules  --link-->  ~/.claude/rig/deps/<skill>/<hash>/node_modules
 *
 * <hash> is taken over the skill's committed package.json + package-lock.json, so each plugin version links the deps
 * its own lockfile describes; two cached versions with different locks never overwrite each other. A link (junction on
 * Windows, symlink elsewhere) keeps every path and bare `import` working: Node resolves packages from the importing
 * file's directory upward, for ESM as for CJS (NODE_PATH would not reach ESM). Deleting a plugin version removes the
 * link, never its target (checked on Windows: Node rm, PS 5.1 Remove-Item, rmdir /s, rm -rf).
 *
 * install(): `npm ci --ignore-scripts` from the committed lock, then only the named post-install steps (puppeteer's
 * browser download), then an import check, then `.rig-ready` last. No install script of any other package runs, on
 * any npm version. Only `rig-init --deps` calls it, behind its terminal consent gate.
 * link(): fs only, no npm, never throws; run by SessionStart in every session and by install(). Links only in a plugin
 * copy under the Claude Code plugin cache, never in a dev checkout.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const READY_MARKER = '.rig-ready';

/** Skills with npm dependencies. `verify` runs as an ES module in the deps dir after the install. */
const SKILLS = [
  {
    name: 'browser', dir: 'skills/browser/scripts', minNode: '22.12.0',
    post: [{ label: 'download the browser for puppeteer', script: 'node_modules/puppeteer/install.mjs' }],
    verify: "const p = (await import('puppeteer')).default; await import('sharp'); if (!(await import('node:fs')).existsSync(await p.executablePath())) { console.error('puppeteer browser missing'); process.exit(3); }",
  },
  { name: 'mcp', dir: 'skills/mcp/scripts', omitDev: true, verify: "await import('@modelcontextprotocol/sdk/client/index.js');" },
  { name: 'markdown-viewer', dir: 'skills/markdown-viewer', verify: "await import('marked'); await import('highlight.js'); await import('gray-matter');" },
];

const depsRoot = (home = os.homedir()) => path.join(home, '.claude', 'rig', 'deps');
const skillByName = (name) => SKILLS.find((s) => s.name === name);
const selectSkills = (names) => (!names || names === 'all' ? SKILLS : [].concat(names).map((n) => {
  const s = skillByName(n);
  if (!s) throw new Error(`unknown skill: ${n} (known: ${SKILLS.map((k) => k.name).join(', ')})`);
  return s;
}));

/** sha256 (16 hex) over the skill's package.json and package-lock.json, line endings normalized. Null without a lock. */
function lockHash(pluginRoot, skill, fsImpl = fs) {
  const dir = path.join(pluginRoot, skill.dir);
  const lock = path.join(dir, 'package-lock.json');
  if (!fsImpl.existsSync(lock)) return null;
  const h = crypto.createHash('sha256');
  for (const f of [path.join(dir, 'package.json'), lock]) h.update(fsImpl.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')).update('\0');
  return h.digest('hex').slice(0, 16);
}

const isReady = (dir, hash, fsImpl = fs) => {
  try { return fsImpl.readFileSync(path.join(dir, READY_MARKER), 'utf8').trim() === hash; } catch { return false; }
};

const realpathOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const samePath = (a, b) => Boolean(a && b) && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** True when pluginRoot is a copy under a Claude Code plugin cache (~/.claude/plugins/cache, or CLAUDE_CONFIG_DIR's). */
function isCachedPluginCopy(pluginRoot, { home = os.homedir(), env = process.env } = {}) {
  if (!fs.existsSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'))) return false;
  const root = realpathOrNull(pluginRoot);
  if (!root) return false;
  const caches = [path.join(home, '.claude', 'plugins', 'cache')];
  if (env.CLAUDE_CONFIG_DIR) caches.push(path.join(env.CLAUDE_CONFIG_DIR, 'plugins', 'cache'));
  return caches.some((c) => {
    const real = realpathOrNull(c);
    if (!real) return false;
    const rel = path.relative(process.platform === 'win32' ? real.toLowerCase() : real, process.platform === 'win32' ? root.toLowerCase() : root);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
}

/** Point <pluginRoot>/<skill.dir>/node_modules at `target`. Replaces only a link; never touches a real directory. */
function placeLink(linkPath, target) {
  let st = null;
  try { st = fs.lstatSync(linkPath); } catch { /* absent */ }
  if (st && !st.isSymbolicLink()) return 'realDir';
  if (st && samePath(realpathOrNull(linkPath), realpathOrNull(target))) return 'ok';
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  const tmp = `${linkPath}.rig-tmp-${process.pid}`;
  try { fs.unlinkSync(tmp); } catch { /* no leftover */ }
  fs.symlinkSync(target, tmp, type);
  try {
    fs.renameSync(tmp, linkPath); // atomic on POSIX; Windows refuses to rename over a junction
  } catch {
    try { fs.unlinkSync(linkPath); } catch { /* raced away */ }
    try { fs.renameSync(tmp, linkPath); } catch (err) {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      if (!samePath(realpathOrNull(linkPath), realpathOrNull(target))) throw err; // another session linked it first
    }
  }
  return 'linked';
}

/**
 * Link every selected skill's node_modules to its ready deps dir. Never throws.
 * @returns {{name: string, status: 'ok'|'linked'|'missing'|'outdated'|'realDir'|'skipped'|'error', detail?: string}[]}
 *   missing: never installed; outdated: an install exists, but for another lockfile (run rig-init --deps).
 */
function link({ pluginRoot, home = os.homedir(), env = process.env, names = 'all' } = {}) {
  if (!isCachedPluginCopy(pluginRoot, { home, env })) return selectSkills(names).map((s) => ({ name: s.name, status: 'skipped' }));
  return selectSkills(names).map((skill) => {
    try {
      const hash = lockHash(pluginRoot, skill);
      if (!hash) return { name: skill.name, status: 'skipped', detail: 'no package-lock.json' };
      const dir = path.join(depsRoot(home), skill.name, hash);
      if (!isReady(dir, hash)) {
        const other = fs.existsSync(path.join(depsRoot(home), skill.name)) && fs.readdirSync(path.join(depsRoot(home), skill.name)).length > 0;
        return { name: skill.name, status: other ? 'outdated' : 'missing' };
      }
      const status = placeLink(path.join(pluginRoot, skill.dir, 'node_modules'), path.join(dir, 'node_modules'));
      return { name: skill.name, status, detail: status === 'realDir' ? path.join(pluginRoot, skill.dir, 'node_modules') : undefined };
    } catch (err) {
      return { name: skill.name, status: 'error', detail: err.message };
    }
  });
}

const versionAtLeast = (have, want) => {
  const a = have.replace(/^v/, '').split('.').map(Number);
  const b = want.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
};

function run(spawn, cmd, args, opts, label) {
  const res = args ? spawn(cmd, args, { stdio: 'inherit', ...opts }) : spawn(cmd, { stdio: 'inherit', ...opts });
  if (res.error) throw new Error(`${label}: cannot run ${cmd}: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`${label} failed (exit ${res.status})`);
}

/** Run npm with fixed arguments (no user input). Windows: npm is npm.cmd, which needs a shell; one command string and no
 * args array there (Node DEP0190 warns about args with shell: true). */
function runNpm(spawn, platform, args, opts, label) {
  if (platform === 'win32') return run(spawn, `npm ${args.join(' ')}`, undefined, { ...opts, shell: true }, label);
  return run(spawn, 'npm', args, opts, label);
}

/**
 * Install (when not ready) and link the selected skills' deps. Callers: `rig-init --deps` only.
 * @returns {{name: string, status: 'ok'|'installed'|'failed', link?: string, detail?: string}[]}
 */
function install({ pluginRoot, home = os.homedir(), env = process.env, names = 'all', spawn = spawnSync, platform = process.platform, nodeVersion = process.version, log = (s) => process.stdout.write(`${s}\n`) } = {}) {
  const results = [];
  for (const skill of selectSkills(names)) {
    try {
      if (skill.minNode && !versionAtLeast(nodeVersion, skill.minNode)) throw new Error(`needs Node.js ${skill.minNode} or newer (this is ${nodeVersion})`);
      const hash = lockHash(pluginRoot, skill);
      if (!hash) throw new Error(`no package-lock.json in ${skill.dir}`);
      const dir = path.join(depsRoot(home), skill.name, hash);
      let status = 'ok';
      if (!isReady(dir, hash)) {
        log(`Installing ${skill.name} dependencies into ${dir}...`);
        fs.rmSync(dir, { recursive: true, force: true }); // a half-built dir (no marker) from an interrupted run
        fs.mkdirSync(dir, { recursive: true });
        for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(pluginRoot, skill.dir, f), path.join(dir, f));
        const args = ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(skill.omitDev ? ['--omit=dev'] : [])];
        runNpm(spawn, platform, args, { cwd: dir, env }, `npm ci (${skill.name})`);
        for (const step of skill.post || []) {
          log(`${skill.name}: ${step.label}...`);
          run(spawn, process.execPath, [step.script], { cwd: dir, env }, `${skill.name}: ${step.label}`);
        }
        run(spawn, process.execPath, ['--input-type=module', '-e', skill.verify], { cwd: dir, env }, `${skill.name}: import check`);
        fs.writeFileSync(path.join(dir, READY_MARKER), `${hash}\n`); // last
        status = 'installed';
      }
      const [linked] = link({ pluginRoot, home, env, names: skill.name });
      results.push({ name: skill.name, status, link: linked.status, detail: linked.detail });
    } catch (err) {
      results.push({ name: skill.name, status: 'failed', detail: err.message });
    }
  }
  try { gc({ home, env, keepRoot: pluginRoot }); } catch { /* best effort */ }
  return results;
}

/**
 * Remove deps dirs no cached Rig version refers to (its lockfile hash), so old installs do not pile up.
 * Looks at every <cache>/<marketplace>/rig/<version> under ~/.claude/plugins/cache and $CLAUDE_CONFIG_DIR/plugins/cache,
 * and always keeps the hashes of `keepRoot` (the plugin copy just installed for).
 */
function gc({ home = os.homedir(), env = process.env, keepRoot = null } = {}) {
  const caches = [path.join(home, '.claude', 'plugins', 'cache')];
  if (env.CLAUDE_CONFIG_DIR) caches.push(path.join(env.CLAUDE_CONFIG_DIR, 'plugins', 'cache'));
  const wanted = new Map(SKILLS.map((s) => [s.name, new Set()]));
  const want = (root) => {
    for (const s of SKILLS) {
      try { const h = lockHash(root, s); if (h) wanted.get(s.name).add(h); } catch { /* unreadable version */ }
    }
  };
  if (keepRoot) want(keepRoot);
  for (const cache of caches) {
    let markets;
    try { markets = fs.readdirSync(cache); } catch { continue; }
    for (const m of markets) {
      let versions;
      try { versions = fs.readdirSync(path.join(cache, m, 'rig')); } catch { continue; }
      for (const v of versions) want(path.join(cache, m, 'rig', v));
    }
  }
  const removed = [];
  for (const s of SKILLS) {
    const base = path.join(depsRoot(home), s.name);
    let hashes;
    try { hashes = fs.readdirSync(base); } catch { continue; }
    if (wanted.get(s.name).size === 0) continue; // no cached version found: do not guess
    for (const h of hashes) {
      if (wanted.get(s.name).has(h)) continue;
      fs.rmSync(path.join(base, h), { recursive: true, force: true });
      removed.push(path.join(base, h));
    }
  }
  return removed;
}

/** One line for the session context about deps that need the user, or '' when there is nothing to say. */
function describeLinkResults(results) {
  const outdated = results.filter((r) => r.status === 'outdated').map((r) => r.name);
  const realDirs = results.filter((r) => r.status === 'realDir');
  const lines = [];
  if (outdated.length) lines.push(`Skill npm deps out of date after a Rig update (${outdated.join(', ')}): ask the user to run \`rig-init --deps\` in a terminal outside Claude Code.`);
  for (const r of results.filter((x) => x.status === 'error')) lines.push(`${r.name}: could not link the shared npm deps (${r.detail}); the skill will not run until the user runs \`rig-init --deps\` again.`);
  for (const r of realDirs) lines.push(`${r.name}: ${r.detail} is a real directory, not the shared deps link. Do not run npm install there; ask the user to delete that folder and run \`rig-init --deps\`.`);
  return lines.join('\n');
}

module.exports = { SKILLS, READY_MARKER, depsRoot, lockHash, isCachedPluginCopy, placeLink, link, install, gc, describeLinkResults, versionAtLeast };
