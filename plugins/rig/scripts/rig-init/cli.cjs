'use strict';
const { rigInitTerminalCommand } = require('../../hooks/lib/rig-init-terminal-command.cjs');
/**
 * rig-init CLI (`bin/rig-init`). Read-only verb: --plan [--json]. Apply verbs: --runtime, --permissions, --deps; several
 * apply verbs in one call run in that order, each with its own preview and y/N.
 * The 1.x migration verbs (--migrate, --resume, --restore, --global, --project) were removed in 2.1.0: they exit 2
 * with the route through Rig 2.0.10 (MIGRATION_REMOVED).
 *
 * Consent (red team: failure-modes #3, security #3): an apply verb never runs inside a Claude Code session
 * (CLAUDECODE is set) and never without a terminal; it prints the exact command to run instead. In a terminal it
 * shows what will change and asks y/N. There is no `--yes` and no environment switch that skips the question.
 * `main` takes its streams and answers as parameters so tests can drive it; the real entry point passes the process.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { applyRefusal, askYesNo } = require('./terminal-consent-gate.cjs');
const { readJsonFile, backupsDirFor } = require('./settings-json-io-and-backup-dir.cjs');
const perms = require('./user-settings-permissions-and-runtime.cjs');
const { checkClaudeCodeVersion, describeVersionCheck } = require('./cc-version-check.cjs');
const { runSkillsInstaller } = require('./skills-dependency-installer-runner.cjs');
const { runDepsSetup, EXIT_PARTIAL } = require('./deps-setup.cjs');

const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const HELP = `Usage: rig-init <verb> [<verb>...]
  --plan [--json]                 show what the other verbs would change (read-only; also runs inside Claude Code)
  --runtime                       write ~/.claude/rig/runtime (statusline, remote worker) and the statusLine setting
  --permissions                   merge the reviewed ask/deny rules into ~/.claude/settings.json
  --deps                          install what the skills need: ffmpeg, imagemagick, pnpm, repomix, the skills' npm
                                  deps (~/.claude/rig/deps, kept across updates) and the Python venv (~/.claude/rig/venv)
Apply verbs can be combined (rig-init --runtime --permissions --deps); they run in that order. Every verb except
--plan changes your configuration: it runs only in a terminal outside Claude Code and asks for confirmation. There is
no option to skip that.
Exit codes: 0 done, 1 error, 2 refused or bad usage, 3 partly done (--deps: Python or skill deps missing).`;

const APPLY_ORDER = ['--runtime', '--permissions', '--deps'];
const VERBS = ['--plan', ...APPLY_ORDER];
const REMOVED = ['--migrate', '--resume', '--restore', '--global', '--project'];
const MIGRATION_DOC = 'https://github.com/hoadh/rig/blob/main/docs/how-to/migrate-from-rig-1x.md';
const MIGRATION_REMOVED = `1.x migration was removed in 2.1.0. To migrate a 1.x install, or to finish or undo a 2.0.x migration, use Rig 2.0.10: ${MIGRATION_DOC}`;

class RemovedVerbError extends Error {}

/**
 * Strict parse: unknown flags are errors; a removed 1.x verb is its own error (exit 2 with the 2.0.10 route).
 * `verbs`: the apply verbs in APPLY_ORDER, or ['--plan'] alone. `verb`: the first of them (kept for callers).
 */
function parseArgs(argv) {
  const o = { verb: null, verbs: [], json: false, help: false };
  const seen = new Set();
  for (const a of argv) {
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--json') o.json = true;
    else if (REMOVED.includes(a)) throw new RemovedVerbError(`${a}: ${MIGRATION_REMOVED}`);
    else if (VERBS.includes(a)) seen.add(a);
    else throw new Error(`unknown option: ${a}`);
  }
  if (seen.has('--plan') && seen.size > 1) throw new Error('--plan goes alone (it only shows what the other verbs would change)');
  o.verbs = seen.has('--plan') ? ['--plan'] : APPLY_ORDER.filter((v) => seen.has(v));
  o.verb = o.verbs[0] || null;
  if (o.json && o.verb !== '--plan') throw new Error('--json goes with --plan');
  return o;
}

/** The worse of two exit codes for a multi-verb run: 1 (error) over 3 (partial) over 0. */
const worseExit = (a, b) => ([a, b].includes(1) ? 1 : [a, b].includes(EXIT_PARTIAL) ? EXIT_PARTIAL : Math.max(a, b));

const quote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\$`])/g, '\\$1')}"`);

function readRigVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version; } catch { return 'unknown'; }
}

/**
 * Unfinished 2.0.x migrations: backup dirs under ~/.claude/rig-backups whose journal is not `done` and that were not
 * restored (restore.cjs writes restored.json but leaves the journal as it was). 2.1 cannot finish them; --plan names
 * them so the user can finish with 2.0.10 or undo with the backup's own restore.cjs.
 * @returns {{dir: string, kind: string, root: string|null}[]}
 */
function pendingMigrations(home) {
  const root = backupsDirFor(home);
  const found = [];
  let groups;
  try { groups = fs.readdirSync(root, { withFileTypes: true }); } catch { return found; }
  for (const group of groups) {
    if (!group.isDirectory() || group.name === 'user-settings') continue;
    let names;
    try { names = fs.readdirSync(path.join(root, group.name)); } catch { continue; }
    for (const name of names) {
      const dir = path.join(root, group.name, name);
      try {
        const journal = readJsonFile(path.join(dir, 'journal.json')).value;
        if (!journal || journal.status === 'done' || fs.existsSync(path.join(dir, 'restored.json'))) continue;
        found.push({ dir, kind: journal.kind === 'project' ? 'project' : 'global', root: typeof journal.root === 'string' ? journal.root : null });
      } catch { /* unreadable journal: not a migration we can describe */ }
    }
  }
  return found.sort((a, b) => a.dir.localeCompare(b.dir));
}

/** One line per unfinished migration: what it covers, the 2.0.10 resume command for that scope, and the undo. */
function describePending({ dir, kind, root }) {
  const scope = kind === 'project' && root ? `--project ${quote(root)}` : '--global';
  const what = kind === 'project' && root ? `the project ${root}` : '~/.claude';
  return `A 2.0.x migration of ${what} is unfinished (${dir}). Rig 2.1 cannot finish it. Install Rig 2.0.10 (${MIGRATION_DOC}) and run its \`rig-init --migrate --resume ${scope}\` in a terminal, or undo it: disable the Rig plugin, then node "${path.join(dir, 'restore.cjs')}".`;
}

/**
 * Internal entry with injectable streams, env, TTY flags, answers and ancestry: for tests only. The bin and `main()` never
 * use it, and the apply path runs the same gate (CLAUDECODE, TTY, Claude Code ancestry, prompt) wherever it is called from.
 * @param {object} io { argv, env, home, stdout, stderr, stdinIsTTY, stdoutIsTTY, ask, ancestors, pluginRoot, checkVersion, runInstaller, depsSetup }
 * @returns {Promise<number>} exit code: 0 ok, 1 error, 2 refused (not a terminal / inside Claude Code), bad usage or a removed 1.x verb,
 *   3 partly done (--deps: Python or skill npm deps missing)
 */
async function mainWithIo(io = {}) {
  const {
    argv = process.argv.slice(2), env = process.env, home = os.homedir(),
    stdout = (s) => process.stdout.write(`${s}\n`), stderr = (s) => process.stderr.write(`${s}\n`),
    stdinIsTTY = Boolean(process.stdin.isTTY), stdoutIsTTY = Boolean(process.stdout.isTTY),
    ask = askYesNo, pluginRoot = PLUGIN_ROOT, checkVersion = checkClaudeCodeVersion, runInstaller = runSkillsInstaller, ancestors,
    depsSetup = runDepsSetup,
  } = io;
  let o;
  try {
    o = parseArgs(argv);
  } catch (err) {
    stderr(err instanceof RemovedVerbError ? `rig-init ${err.message}` : `rig-init: ${err.message}\n${HELP}`);
    return 2;
  }
  if (o.help || !o.verb) { stdout(HELP); return o.help ? 0 : 2; }

  try {
    if (o.verb === '--plan') return await runPlan(o, { home, stdout, pluginRoot, checkVersion });

    const refusal = applyRefusal({ env, stdinIsTTY, stdoutIsTTY, ancestors, command: `${rigInitTerminalCommand(path.resolve(__dirname, '..', '..'))} ${argv.map(quote).join(' ')}` });
    if (refusal) { stderr(refusal.trimEnd()); return 2; }
    const versionWarning = describeVersionCheck(checkVersion());
    if (versionWarning) stderr(versionWarning);
    const confirm = async (question) => { if (!(await ask(question))) { stdout('Cancelled, nothing changed.'); return false; } return true; };
    const ctx = { o, home, env, stdout, stderr, confirm, ask, pluginRoot, runInstaller, depsSetup };
    const steps = { '--runtime': runRuntime, '--permissions': runPermissions, '--deps': runDeps };
    let exit = 0;
    for (const verb of o.verbs) {
      if (o.verbs.length > 1) stdout(`\n=== rig-init ${verb} ===`);
      exit = worseExit(exit, await steps[verb](ctx));
      if (exit === 1) break; // an error stops the run; a partial --deps is last anyway
    }
    return exit;
  } catch (err) {
    stderr(`rig-init: ${err.message}`);
    return 1;
  }
}

async function runPlan(o, { home, stdout, pluginRoot, checkVersion }) {
  const permissions = perms.planPermissions({ home });
  const runtime = perms.planRuntime({ home, pluginRoot });
  const claudeCode = checkVersion();
  const pending = pendingMigrations(home);
  if (o.json) {
    stdout(JSON.stringify({ rigInitVersion: readRigVersion(), claudeCode, home, permissions, runtime, pendingMigrations: pending }, null, 2));
    return 0;
  }
  const warning = describeVersionCheck(claudeCode);
  if (warning) stdout(warning);
  for (const p of pending) stdout(describePending(p));
  const permText = [permissions.needed ? `${permissions.needed} rule(s) to add` : '', permissions.retireCount ? `${permissions.retireCount} older rule(s) it offers to remove` : ''].filter(Boolean).join('; ');
  stdout(`Permissions (--permissions): ${permText || 'up to date'}`);
  stdout(`Runtime (--runtime): ${runtime.installedVersion ? `installed ${runtime.installedVersion}` : 'not installed'}; statusLine ${runtime.statusLine === 'other' ? 'is your own and stays' : 'will point at the runtime copy'}`);
  return 0;
}

/**
 * Two separate questions: add the missing rules (yes adds, nothing else changes), then, only when the user still has
 * rules an older template added and this one replaces, whether to remove those exact rules (default no).
 */
async function runPermissions({ home, stdout, ask }) {
  const plan = perms.planPermissions({ home });
  if (!plan.needed && !plan.retireCount) { stdout('Permissions already include every rule of the template.'); return 0; }
  let add = false;
  if (plan.needed) {
    stdout(`Add ${plan.missing.ask.length} ask and ${plan.missing.deny.length} deny rule(s) to ${plan.file} (a copy of the file is saved first):`);
    for (const rule of [...plan.missing.ask.map((r) => `ask  ${r}`), ...plan.missing.deny.map((r) => `deny ${r}`)]) stdout(`  ${rule}`);
    add = await ask('Add these rules?');
  }
  let retire = false;
  // Offer the removal only when the replacing ask rules are (or are about to be) in place, so the folders never end up unguarded.
  if (plan.retireCount && (add || plan.missing.ask.length === 0)) {
    stdout('Rig 2.1.0 added these deny rules. This version asks before reading those folders instead, and still denies edits there. Remove these exact rules? If you wrote them yourself, answer N:');
    for (const rule of [...plan.retire.ask.map((r) => `ask  ${r}`), ...plan.retire.deny.map((r) => `deny ${r}`)]) stdout(`  ${rule}`);
    retire = await ask('Remove these rules?');
  }
  if (!add && !retire) { stdout('Cancelled, nothing changed.'); return 0; }
  const res = perms.applyPermissions({ home, retire, addMissing: add });
  const parts = [res.added ? `added ${res.added}` : '', res.removed ? `removed ${res.removed}` : ''].filter(Boolean).join(', ');
  stdout(`Rules ${parts || 'unchanged'}.${res.backup ? ` Backup: ${res.backup}` : ''}`);
  return 0;
}

async function runRuntime({ home, stdout, confirm, pluginRoot }) {
  const plan = perms.planRuntime({ home, pluginRoot });
  stdout(`Copy the Rig runtime (statusline, remote worker) to ${plan.runtimeDir}${plan.willSetStatusLine ? ' and set statusLine in ~/.claude/settings.json to use it' : '; your own statusLine stays'}.`);
  if (!(await confirm('Write the runtime copy?'))) return 0;
  const res = perms.applyRuntime({ home, pluginRoot });
  stdout(`Runtime ${res.runtime.status} (${res.runtime.version}). statusLine: ${res.statusLine}.${res.backup ? ` Backup: ${res.backup}` : ''}`);
  return 0;
}

/** --deps: see deps-setup.cjs. Asks its own questions (the whole run, then an optional Python install). */
function runDeps({ home, env, stdout, ask, pluginRoot, runInstaller, depsSetup }) {
  return depsSetup({ pluginRoot, home, env, stdout, ask, runInstaller });
}

/** The real CLI: process argv, env, TTY and prompt, whatever the caller passes. */
function main() {
  return mainWithIo({});
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; });
}

module.exports = { main, parseArgs, pendingMigrations, HELP, MIGRATION_REMOVED, APPLY_ORDER, _mainWithIo: mainWithIo };
