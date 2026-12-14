#!/usr/bin/env node
/** Tests for skill-npm-deps.cjs: lock-hash dirs, link placement and repair, install steps (npm stubbed), gc. */
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const deps = require('./skill-npm-deps.cjs');

const tmps = [];
after(() => tmps.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

/** A fake home with a Rig plugin copy in the plugin cache; `lock` varies the lockfile content per version. */
function fixture({ version = '9.9.9', lock = 'v1', home } = {}) {
  if (!home) { home = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-deps-')); tmps.push(home); }
  const root = path.join(home, '.claude', 'plugins', 'cache', 'mkt', 'rig', version);
  fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), '{"name":"rig"}');
  for (const s of deps.SKILLS) {
    const dir = path.join(root, s.dir);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), `{"name":"${s.name}"}\n`);
    fs.writeFileSync(path.join(dir, 'package-lock.json'), `{"lock":"${lock}"}\n`);
  }
  return { home, root };
}

/** Make a ready deps dir for a skill as install() would leave it. */
function makeReady(home, root, name) {
  const skill = deps.SKILLS.find((s) => s.name === name);
  const hash = deps.lockHash(root, skill);
  const dir = path.join(deps.depsRoot(home), name, hash);
  fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(dir, deps.READY_MARKER), `${hash}\n`);
  return dir;
}

describe('lockHash', () => {
  it('needs a lockfile and ignores line endings', () => {
    const { root } = fixture();
    const skill = deps.SKILLS[0];
    const h = deps.lockHash(root, skill);
    assert.match(h, /^[0-9a-f]{16}$/);
    const lock = path.join(root, skill.dir, 'package-lock.json');
    fs.writeFileSync(lock, fs.readFileSync(lock, 'utf8').replace(/\n/g, '\r\n'));
    assert.strictEqual(deps.lockHash(root, skill), h);
    fs.rmSync(lock);
    assert.strictEqual(deps.lockHash(root, skill), null);
  });
});

describe('isCachedPluginCopy', () => {
  it('is true only for a plugin copy under the plugin cache', () => {
    const { home, root } = fixture();
    assert.strictEqual(deps.isCachedPluginCopy(root, { home, env: {} }), true);
    const dev = path.join(home, 'work', 'rig', 'plugins', 'rig');
    fs.mkdirSync(path.join(dev, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(dev, '.claude-plugin', 'plugin.json'), '{}');
    assert.strictEqual(deps.isCachedPluginCopy(dev, { home, env: {} }), false);
    assert.strictEqual(deps.isCachedPluginCopy(path.join(home, 'nope'), { home, env: {} }), false);
  });
});

describe('link', () => {
  it('reports missing, then links, then is a no-op, and leaves a dev checkout alone', () => {
    const { home, root } = fixture();
    assert.deepStrictEqual(deps.link({ pluginRoot: root, home, env: {}, names: 'browser' }), [{ name: 'browser', status: 'missing' }]);
    const dir = makeReady(home, root, 'browser');
    const linkPath = path.join(root, 'skills/browser/scripts', 'node_modules');
    assert.strictEqual(deps.link({ pluginRoot: root, home, env: {}, names: 'browser' })[0].status, 'linked');
    assert.strictEqual(fs.realpathSync(linkPath), fs.realpathSync(path.join(dir, 'node_modules')));
    assert.ok(fs.existsSync(path.join(linkPath, 'pkg')));
    assert.strictEqual(deps.link({ pluginRoot: root, home, env: {}, names: 'browser' })[0].status, 'ok');
    const dev = path.join(home, 'dev');
    assert.ok(deps.link({ pluginRoot: dev, home, env: {} }).every((r) => r.status === 'skipped'));
  });
  it('repoints a link that goes elsewhere, and never touches a real node_modules dir', () => {
    const { home, root } = fixture();
    const dir = makeReady(home, root, 'mcp');
    const elsewhere = path.join(home, 'elsewhere');
    fs.mkdirSync(path.join(elsewhere, 'evil'), { recursive: true });
    const linkPath = path.join(root, 'skills/mcp/scripts', 'node_modules');
    fs.symlinkSync(elsewhere, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    assert.strictEqual(deps.link({ pluginRoot: root, home, env: {}, names: 'mcp' })[0].status, 'linked');
    assert.strictEqual(fs.realpathSync(linkPath), fs.realpathSync(path.join(dir, 'node_modules')));
    assert.ok(fs.existsSync(path.join(elsewhere, 'evil')), 'old target kept');
    makeReady(home, root, 'markdown-viewer');
    const real = path.join(root, 'skills/markdown-viewer', 'node_modules');
    fs.mkdirSync(path.join(real, 'mine'), { recursive: true });
    const [r] = deps.link({ pluginRoot: root, home, env: {}, names: 'markdown-viewer' });
    assert.strictEqual(r.status, 'realDir');
    assert.ok(fs.existsSync(path.join(real, 'mine')));
    assert.match(deps.describeLinkResults([r]), /real directory[\s\S]*rig-init --deps/);
  });
  it('says outdated when only another lockfile was installed', () => {
    const { home, root } = fixture({ version: '1.0.0', lock: 'old' });
    makeReady(home, root, 'browser');
    const next = fixture({ home, version: '1.0.1', lock: 'new' });
    const [r] = deps.link({ pluginRoot: next.root, home, env: {}, names: 'browser' });
    assert.strictEqual(r.status, 'outdated');
    assert.match(deps.describeLinkResults([r]), /out of date[\s\S]*rig-init --deps/);
    assert.strictEqual(deps.describeLinkResults([{ name: 'x', status: 'ok' }, { name: 'y', status: 'missing' }]), '');
  });
});

describe('install', () => {
  /** npm stub: `ci` creates node_modules; `failOn` makes a step fail. */
  function stubSpawn({ failOn } = {}) {
    const calls = [];
    const spawn = (cmd, args, opts) => {
      if (!Array.isArray(args)) { opts = args; args = undefined; }
      const line = [cmd, ...(args || [])].join(' ');
      calls.push({ line, opts });
      if (failOn && line.includes(failOn)) return { status: 1 };
      if (/\bci\b/.test(line)) fs.mkdirSync(path.join(opts.cwd, 'node_modules'), { recursive: true });
      return { status: 0 };
    };
    return { spawn, calls };
  }
  it('runs npm ci without install scripts, the named post step, the import check, then marks and links', () => {
    const { home, root } = fixture();
    const { spawn, calls } = stubSpawn();
    const res = deps.install({ pluginRoot: root, home, env: {}, spawn, platform: 'linux', nodeVersion: 'v24.0.0', log: () => {} });
    assert.deepStrictEqual(res.map((r) => [r.name, r.status, r.link]), [['browser', 'installed', 'linked'], ['mcp', 'installed', 'linked'], ['markdown-viewer', 'installed', 'linked']]);
    const npmLines = calls.filter((c) => c.line.startsWith('npm ')).map((c) => c.line);
    assert.deepStrictEqual(npmLines, ['npm ci --ignore-scripts --no-audit --no-fund', 'npm ci --ignore-scripts --no-audit --no-fund --omit=dev', 'npm ci --ignore-scripts --no-audit --no-fund']);
    assert.ok(calls.some((c) => c.line.endsWith('node_modules/puppeteer/install.mjs')));
    assert.strictEqual(calls.filter((c) => c.line.includes('--input-type=module')).length, 3);
    const again = stubSpawn();
    const res2 = deps.install({ pluginRoot: root, home, env: {}, spawn: again.spawn, platform: 'linux', nodeVersion: 'v24.0.0', log: () => {} });
    assert.ok(res2.every((r) => r.status === 'ok' && r.link === 'ok'));
    assert.strictEqual(again.calls.length, 0, 'ready deps are not reinstalled');
  });
  it('on Windows runs npm as one shell string with no args array', () => {
    const { home, root } = fixture();
    const { spawn, calls } = stubSpawn();
    deps.install({ pluginRoot: root, home, env: {}, names: 'mcp', spawn, platform: 'win32', nodeVersion: 'v24.0.0', log: () => {} });
    const npm = calls.find((c) => c.line.startsWith('npm '));
    assert.strictEqual(npm.line, 'npm ci --ignore-scripts --no-audit --no-fund --omit=dev');
    assert.strictEqual(npm.opts.shell, true);
  });
  it('a failed step leaves no ready marker and no link; an old Node fails browser only', () => {
    const { home, root } = fixture();
    const { spawn } = stubSpawn({ failOn: '--input-type=module' });
    const [r] = deps.install({ pluginRoot: root, home, env: {}, names: 'markdown-viewer', spawn, platform: 'linux', nodeVersion: 'v24.0.0', log: () => {} });
    assert.strictEqual(r.status, 'failed');
    assert.match(r.detail, /import check failed/);
    const dir = path.join(deps.depsRoot(home), 'markdown-viewer', deps.lockHash(root, deps.SKILLS[2]));
    assert.ok(!fs.existsSync(path.join(dir, deps.READY_MARKER)));
    assert.ok(!fs.existsSync(path.join(root, 'skills/markdown-viewer', 'node_modules')));
    const old = deps.install({ pluginRoot: root, home, env: {}, spawn: stubSpawn().spawn, platform: 'linux', nodeVersion: 'v20.19.0', log: () => {} });
    assert.deepStrictEqual(old.map((x) => x.status), ['failed', 'installed', 'installed']);
    assert.match(old[0].detail, /Node\.js 22\.12\.0/);
  });
});

describe('gc', () => {
  it('removes deps dirs no cached version refers to, and keeps the rest', () => {
    const { home, root } = fixture({ version: '1.0.0', lock: 'a' });
    const keep = makeReady(home, root, 'browser');
    const stale = path.join(deps.depsRoot(home), 'browser', 'deadbeefdeadbeef');
    fs.mkdirSync(stale, { recursive: true });
    assert.deepStrictEqual(deps.gc({ home, env: {} }), [stale]);
    assert.ok(fs.existsSync(keep));
  });
  it('keeps the hashes of the root just installed for and of the CLAUDE_CONFIG_DIR cache', () => {
    const { home, root: old } = fixture({ version: '1.0.0', lock: 'a' });
    const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-cfg-')); tmps.push(cfg);
    const { root: cfgRoot } = fixture({ home: cfg, version: '2.0.0', lock: 'b' });
    const cfgCopy = path.join(cfg, 'plugins', 'cache', 'mkt', 'rig', '2.0.0');
    fs.mkdirSync(path.dirname(cfgCopy), { recursive: true });
    fs.renameSync(cfgRoot, cfgCopy);
    const { root: dev } = fixture({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'rig-dev-')), lock: 'c' });
    tmps.push(path.resolve(dev, '..', '..', '..', '..', '..', '..'));
    const a = makeReady(home, old, 'browser');
    const b = makeReady(home, cfgCopy, 'browser');
    const c = makeReady(home, dev, 'browser');
    assert.deepStrictEqual(deps.gc({ home, env: { CLAUDE_CONFIG_DIR: cfg }, keepRoot: dev }), []);
    for (const d of [a, b, c]) assert.ok(fs.existsSync(d), d);
    assert.deepStrictEqual(deps.gc({ home, env: {} }).sort(), [b, c].sort());
  });
});

describe('describeLinkResults', () => {
  it('names outdated, failed and stray real-dir links; nothing for ok ones', () => {
    assert.strictEqual(deps.describeLinkResults([{ name: 'mcp', status: 'ok' }]), '');
    const text = deps.describeLinkResults([{ name: 'browser', status: 'outdated' }, { name: 'mcp', status: 'error', detail: 'EPERM' }, { name: 'markdown-viewer', status: 'realDir', detail: '/p/nm' }]);
    assert.match(text, /out of date .*browser/);
    assert.match(text, /mcp: could not link .*EPERM/);
    assert.match(text, /markdown-viewer: \/p\/nm is a real directory/);
  });
});

describe('versionAtLeast', () => {
  it('compares semver triples', () => {
    assert.ok(deps.versionAtLeast('v22.12.0', '22.12.0'));
    assert.ok(deps.versionAtLeast('v24.1.0', '22.12.0'));
    assert.ok(!deps.versionAtLeast('v22.11.9', '22.12.0'));
  });
});

describe('shipped lockfiles', () => {
  it('every npm skill ships a package-lock.json that matches its package.json (npm ci needs both in step)', () => {
    const pluginRoot = path.resolve(__dirname, '..');
    for (const s of deps.SKILLS) {
      const dir = path.join(pluginRoot, s.dir);
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
      const root = lock.packages[''];
      assert.deepStrictEqual(root.dependencies || {}, pkg.dependencies || {}, `${s.name}: dependencies`);
      assert.deepStrictEqual(root.devDependencies || {}, pkg.devDependencies || {}, `${s.name}: devDependencies`);
    }
  });
});
