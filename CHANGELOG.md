# Changelog

## 2.2.0 (2026-12-24)

### Breaking

* **Browser skill needs Node.js 22.12 or newer.** Its dependencies moved to puppeteer 26 and sharp 0.35 (fixes the high-severity advisories in basic-ftp, extract-zip and libvips that `npm audit` reported for puppeteer 24 and sharp 0.33).
* **`rig-init` exit code 3 = partly done.** `--deps` returns 3 when Python or a skill's npm deps are missing, or the installer could not install an optional package. 2 still means refused or bad usage.

### Features

* **Skill npm deps survive plugin updates.** `rig-init --deps` installs the npm deps of browser, mcp and markdown-viewer from their committed `package-lock.json` (`npm ci --ignore-scripts`; only puppeteer's browser download runs) into `~/.claude/rig/deps/<skill>/<lock hash>/` and links them into the plugin copy (junction on Windows, symlink elsewhere). Every session start relinks, so an update with the same lockfile needs no reinstall; a changed lockfile gets its own directory and a one-line notice to rerun `rig-init --deps`. Unused hashes are removed. The bins `rig-browser`, `rig-mcp` and `rig-markdown-viewer` say what to do when deps are missing.
* **One command for the whole setup.** Apply verbs combine: `rig-init --runtime --permissions --deps` runs them in that order, each with its own preview and y/N. There is still no `--yes`.
* **`rig-init --deps` handles Python.** One venv for a plugin install (`~/.claude/rig/venv`, built by `rig-python`). On Windows without Python, a second question offers `winget install Python.Python.3.12` for this user (on PATH, with the `py` launcher). `rig-python` finds per-user Python installs that are not on PATH yet, and honours `RIG_SYSTEM_PYTHON`.

### Changes

* **Permissions template.** Every secret `Read` ask rule has an `Edit` twin. Reading `node_modules` and `coverage` now asks instead of being denied, and editing them is denied. Checked on Claude Code 2.1.353: in bypass mode the `Read` tool still asks for these paths, while Bash (`cat node_modules/...`) runs without asking. A 2.1.0 install keeps its old `Read` deny rules unless the user says yes to a separate question (default no).
* **Skills installer, plugin installs.** It installs only ffmpeg, imagemagick, pnpm and repomix; it runs with `-Y` / `--yes` after `rig-init`'s question (no second prompt) and without `NON_INTERACTIVE` from the environment. State and the error summary live in `~/.claude/rig/install/`. The generated Antigravity copy keeps installing skill deps in place and building `skills/.venv`.
* **Docs.** The browser, mcp and markdown-viewer skills and the `mcp-runner` agent no longer tell anyone to run `npm install` in the plugin dir; mcp uses `rig-mcp` instead of `npx tsx`.
* **Fewer questions to the user in `/rig:team`.** In one long team run, the user was asked far too often even in bypass mode, for two reasons:
  * The lead repeated the same list of open decisions about 150 times, once for each teammate message. Now it lists them once and again only when one is added, answered or becomes urgent; a reply after a teammate message says what changed.
  * Teammates wrote files with Bash heredocs (`cat > f <<EOF`, `python - <<EOF`) and `sed -i`. Claude Code's dangerous-removal check stopped 10 of those for the user, and the lead could not answer the prompts. The team rules now say to write files with `Write` or `Edit`, and never to `rm` a path built from a variable that may be empty.

### Fixes

* **Installer report tells the truth.** FFmpeg and ImageMagick installed by winget are found in the same run (PATH is merged from the registry, not replaced, so fnm/volta entries survive). pnpm and repomix are checked right after their install, with the exact PATH fix when the npm prefix is not on PATH. Critical failures (Python) reach the error summary; remediation lists only what applies; no hint to a venv that was never built. winget says when a package installed machine-wide.
* **Antigravity build on Windows.** The generator reads source text with LF endings, so a checkout with `core.autocrlf` builds the same output as Linux (the `<kit>` section of INSTALLATION.md was kept and the core-rules title was repeated). Skill text that says `rig-init --deps` becomes the skills installer command in the Antigravity copy.
* **No silent sudo.** `install.sh` uses sudo for global npm packages and the Node.js repo setup only with `--with-sudo`.

## 2.1.0 (2026-11-15)

### Breaking

* **1.x migration removed from `rig-init`.** `--migrate`, `--resume`, `--restore`, `--global` and `--project` exit `2` and point to Rig 2.0.10. To migrate a 1.x install, or to finish or undo a 2.0.x migration, run `claude plugin marketplace remove rig-marketplace` (when the marketplace is already added), `claude plugin marketplace add hoadh/rig#release/2.0.x` and then `claude plugin install rig@rig-marketplace` (`release/2.0.x` is permanent). Run the 2.0.10 `rig-init` steps in [Migrate from Rig 1.x](docs/how-to/migrate-from-rig-1x.md). To return, run `claude plugin marketplace remove rig-marketplace`, `claude plugin marketplace add hoadh/rig` and `claude plugin install rig@rig-marketplace`. Old backups still restore with their own `node <backup>/restore.cjs` (disable the plugin first). Hooks no longer yield to a global or project copy: a leftover 1.x hook runs next to the plugin, and session start shows a warning line.

### Features

* **`rig-remote upgrade` updates workers over ssh.** `rig-remote upgrade <machine...> | --all [--check] [--wait] [--json]` checks Claude Code and the plugin on each registered worker, refuses while a run is active (`--wait` waits), runs `claude plugin marketplace update` and `claude plugin update`, refreshes the runtime copy and proves the result with a handshake (version and scripts hash equal to the orchestrator). `--check` changes no plugin, runtime or settings; one failed machine does not stop the others (exit 1). It never edits worker settings. The refresh is the new internal script `plugins/rig/scripts/refresh-runtime-copy.cjs` (the same copy a session start makes). Steps and fallback: [Update the workers](docs/how-to/run-plan-across-machines.md#9-update-the-workers).
* **Version drift shows where you look.** `dispatch`, `run` and `collect --test` print `<machine> runs Rig X, this machine Y: run rig-remote upgrade <machine>` once per machine when a worker is on another minor or patch version (same major; other majors are still refused). `rig-remote machines` adds each worker's Rig version (`rigVersion`, `null` when it does not answer in 5 s, with `rigProbe` telling unreachable from no runtime); `--offline` skips the probe and keeps the old local-only behavior, and `/rig:plan` uses it. The worker `info` reply also carries the scripts hash.

### Changes

* **Consent gate in its own module.** The terminal consent gate moved to `scripts/rig-init/terminal-consent-gate.cjs`; `scripts/release-plugin.cjs` uses it too. No behavior change.
* **`rig:remote` no longer uses a 1.x worker.** The local transport no longer falls back to a 1.x `~/.claude/skills/remote` worker, and version detection no longer reads 1.x `metadata.json`. A 1.x worker reads `unknown` and gets the install hint.
* **Guard still asks for the old verbs.** `bash-safety-guard` still asks before `rig-init --migrate`, `--resume` and `--restore` (cached 2.0.x CLIs still run them), and before any backup `restore.cjs`.

### Fixes

* **Antigravity: the guard checks `run_command` in its own directory.** A `Cwd` that is absolute and exists is where cwd-relative rules (symlink edits, relative secret paths) look; project settings rules still come from the workspace. A `Cwd` that cannot be resolved always asks (a guard deny still wins), instead of checking the wrong directory.
* **Antigravity: tool results never land on the wrong call.** The Stop hook pairs results with calls only within one model step, and only when every call has a result of the right kind; otherwise those calls count as unverified. Checked against a live `agy` 1.5.8 run with parallel calls.
* **Antigravity: no links to skills the plugin does not ship.** Links and paths into `rig:remote`, `rig:team`, `rig:setup` and `rig:statusline` become a short "Claude Code only, not in this plugin" note, and the leftover check enforces it (`rig:teammate` is no longer mistaken for `rig:team`).
* **Antigravity: documented hook precedence.** Probed live with `agy` 1.5.8: Rig's ask wins over another plugin's `allow` or `permissionOverrides`, and another plugin's `overwrite` is applied before Rig checks the command. A workspace `.agents/` hook that rewrites a command is applied after Rig's check and runs without another prompt; the [feature map](docs/reference/antigravity-feature-map.md#guard-and-other-hooks) and the plugin README say so.
* **Antigravity build checks.** The generator ships only git-tracked adapter files; `--check-leftovers` honors `--out`; the version check ignores test helpers under `scripts/antigravity/**/__tests__/` (shipped `__tests__` still count) and refuses a base manifest with an unreadable version instead of treating it as a first release.

## 2.0.10 (2026-11-13)

### Breaking

* **Antigravity plugin replaces `.agent/` and `GEMINI.md`.** Antigravity now reads plugins from `.agents/`, so the generated `.agent/` directory and root `GEMINI.md` are removed. The Antigravity plugin is generated in `antigravity/rig/` and installs with `agy plugin install https://github.com/hoadh/rig/tree/<tag>/antigravity/rig`. Update with uninstall and install (Antigravity has no `update` command). Anyone who copied `.agent/` into a project should delete it and `GEMINI.md`, then install the plugin. Which features work in Antigravity: [Antigravity feature map](docs/reference/antigravity-feature-map.md).

### Features

* **Antigravity plugin with subagents, rules and hooks.** The plugin ships Rig skills, subagents, rules and the Rig hooks through a hook adapter, so hook logic in `plugins/rig/hooks/` is shared with Claude Code. Each subagent gets only the Antigravity tools that match its Claude `tools` list, so read-only roles such as `code-reviewer` cannot write files. Verified features and open checks are listed in the [Antigravity feature map](docs/reference/antigravity-feature-map.md).

### Fixes

* **`mcp` skill and `mcp-runner` no longer say Rig ships a `GEMINI.md`.** The Antigravity rules now come from the plugin.

## 2.0.9 (2026-11-12)

### Fixes

* **`rig-remote` reads a Windows agent's start identity with a 30 s budget.** The PowerShell `Get-Process` read had 10 s; a cold PowerShell start on a loaded host can take longer, and a missed read makes the kill guard refuse to stop that agent. 30 s matches the `rig-init` apply gate.
* **Statusline item test no longer depends on the clock.** The limit markers include the bar or percent, so the far-future reset countdown (`↻ 94972d 5h`) cannot match them; the test failed during one hour of each day.

## 2.0.8 (2026-11-11)

### Features

* **Statusline item toggles.** Every statusline item (21: model, agent, effort, context, 5h and 7d limits, cost, duration, tokens, directory, git branch and state, plan, line changes, config counts, vim mode, output style, version, tools, subagents, todos) can be turned on or off. `/rig:statusline` lists each item with a sample and what it shows, asks which to change and whether for all projects or this one, then previews the result; `rig-statusline` (`--list [--json]`, `--enable`, `--disable`, `--reset`, `--preview`, `--project [dir]`) does the same from Claude Code or a terminal. Settings go to `statuslineItems` in `~/.claude/.rig.json` or `<project>/.claude/.rig.json` (project wins); a hidden item is hidden in the full, compact and minimal layouts, and hiding git, config or the activity rows also skips their git calls, config scan or transcript read. Existing configs render as before. [How-to](docs/how-to/customize-statusline.md)

## 2.0.7 (2026-11-11)

### Changes

* **Faster `code-reviewer`.** Logs of 53 reviewer runs (68 review rounds) showed a median of 3.8 min of work per round, but 63% of wall time idle: one reviewer was kept alive through each fix round with `SendMessage`, it re-ran test suites, linters and builds the tester had already run (one run polled a background `cargo clippy` in a `sleep` loop for about 52 min), and 1278 of its 1460 tool calls were Bash reads (`cat`, `sed`, `grep`) instead of Read and Grep. Now the review spawn prompts in `implement`, `fix`, `pr` and `team` carry the diff range and the latest test results, and every review round spawns a fresh reviewer with the previous findings and the fix diff. The reviewer uses the results it is given and runs only a targeted, foreground command when they are missing or older than the code; it never polls a background job, reads with Read, Grep and Glob in batched turns, and on a re-review checks the earlier findings and the fix diff instead of redoing the whole review. Its edge-case step greps for dependents instead of starting `/rig:explore`.
* **`release-plugin.cjs` needs a dated CHANGELOG section.** A stable release is refused while `CHANGELOG.md` has no `## <version> (YYYY-MM-DD)` heading or still says `(unreleased)`, so the tag and its GitHub Release notes never ship stale text. 2.0.6 was tagged with an undated section.

## 2.0.6 (2026-11-10)

### Fixes

* **Apply verbs on Windows CI timed out in the consent gate.** The gate read the process ancestry before it checked for a terminal, so every piped or CI run of an apply verb (`rig-init`, a backup's `restore.cjs`, `release-plugin.cjs --apply`) started a Windows PowerShell process query; on a loaded CI runner its cold start passed the 30 s limit and the gate refused with "could not check" instead of "needs an interactive terminal". The terminal check now comes first. Every case still refuses, and the only allowed case (a terminal, outside Claude Code) is unchanged; a piped run now always names the missing terminal, also when it runs inside Claude Code or the ancestry cannot be read. Measured on Windows 11 (PowerShell 5.1): the query itself takes 130-210 ms, PowerShell start 1.5-2.5 s. The query also no longer writes progress records to stderr.

## 2.0.5 (2026-11-10)

Three findings of the 2.0.4 live check.

### Fixes

* **Teammates in a resumed session got no Rig context.** After `/resume`, Claude Code names the team from a new id (`session-<new 8>`) while hooks keep the original `session_id`, so `team-context-inject` found no team: no `## Team Context`, `## Your role` or `## Team rules`. When the `session-<8>` lookup misses, the hooks now take the team whose `leadProcess` (recorded in its config) is their parent `claude` process; on Linux its start time and pid namespace are checked too, so a reused pid does not match. A config whose lead process has exited is ignored, so when `/resume` starts a new `claude` process, `session-init` no longer names the team left over from before it. The teammate's task summary reads the task list, which keeps the original session id.
* **Plan-first did not stop the first edit.** Claude Code put the teammate in plan mode, but the mode reached it one turn late (seen with 2.1.322), after it had edited and committed. `/rig:team implement` is now plan-first through the spawn prompt: each dev sends its plan and edits nothing until the lead replies `approved`. Lead plan mode is no longer part of the workflow.
* **The secret-file rule asked on `cat ~/.claude/tasks/<list>/*.json`.** A glob ending in `.json` or `.yml`/`.yaml` now asks only when it spells a secret stem (`*cred*.json`, `secret*.yml`); `*.pem`, `.env*`, `id_*` and `server.*` still ask.

## 2.0.4 (2026-11-10)

Agent Teams rebuilt as a thin layer on Claude Code's own team features (official guide: https://code.claude.com/docs/en/agent-teams).

### Fixes

* **Teammates get their role skill.** Claude Code does not apply an agent's `skills:` preloads to a teammate, so a `rig:researcher` teammate started without the `research` skill. `team-context-inject` now names the `SKILL.md` of each preload (`## Your role`), and says "report findings only" for researcher, code-reviewer and brainstormer.
* **`/rig:team implement` spawned plain subagents.** Its template passed `isolation: "worktree"`, which turns a teammate into a subagent, and `--plan-approval` passed a per-teammate `mode`, which teams do not support. Teammates are now spawned without either; plan-first means the lead is in plan mode before spawning.
* **`session-init` named another session's team.** It took the first directory under `~/.claude/teams`. It now reads only this session's team (`session-<8 chars>`, `leadSessionId` checked) and reports it only when it has teammates.
* **Shutdown** uses Claude Code's shutdown request everywhere; the agents' `shutdown_response` instructions are gone.

### Changes

* **Teammate rules live in one place.** The "Team Mode" section is removed from the 14 agents (so plain subagents no longer load it); `team-context-inject` gives teammates a short `## Team rules` block instead, kept in step with `skills/team/references/team-coordination.md` by a test.
* **New `teammate-idle-guard` (TeammateIdle).** A teammate going idle while it owns an `in_progress` task is sent back once per task to close it or say why ("task status can lag"). Off with `.rig.json` `hooks.teammate-idle-guard: false`; a no-op when the session has no Task tools.
* **`/rig:team` works with or without the Task tools.** Newer models get `TaskCreate`/`TaskList` only with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`; without them each spawn prompt carries the teammate's task.
* **`--delegate` removed.** Its useful part is now the default: while teammates work, the lead does not edit their files; after they report it merges, tests and fixes.
* **Agent teams guide** rewritten (447 to about 100 lines): what Rig adds, usage, what a teammate receives, configuration, limits.

## 2.0.3 (2026-11-10)

### Fixes

* **Agent-team teammates get the team context again.** Claude Code now sends a teammate's SubagentStart with a unique `agent_id` (no `<name>@<team>`) and the teammate's name as `agent_type`. `team-context-inject` found no team and stayed silent, and `subagent-init` used the name instead of the agent definition. A shared resolver takes the team from `session_id` (`session-<8 chars>`, per the agent teams docs; the legacy `name@team` id and the deprecated `team_name` still work), matches the member in the team config, and gives both hooks the team, the peers and the real agent type (`rig:researcher`). Found in the 2.0.2 live check.

## 2.0.2 (2026-11-10)

### Fixes

* **`git-operator` prints the exact result lines.** It now states them itself, marks included (`✓ pushed: <short-hash> -> origin/<branch>`, `✗ push NOT confirmed: ...`, `nothing committed`, `nothing to push`, `nothing to commit (working tree clean)`); the 2.0.1 live check showed the haiku agent dropping the `✓`. A test checks that each line is in both the agent and the git skill.
* **`/rig:code-review` on a directory outside the current repository** goes straight to the `code-reviewer` fallback. The built-in `/code-review` reviews the session's repository and returned nothing for such a path.

## 2.0.1 (2026-11-10)

Fixes found in the first real session on 2.0.0 (hooks, guards and `bin/` passed; see the live checklist in the plan).

### Fixes

* **Core rules reach subagents.** A plugin's `rules/*.md` is not loaded by Claude Code, and subagents do not inherit the session-start text, so subagents ran without the core rules. `subagent-init` now appends them in a plugin install. `.rig.json` `subagent.injectCoreRules: false` turns it off; a 1.x files install keeps the old default (off).
* **Agents load the skills they name.** Seven agents named a skill they could not load (no `Skill` tool, no preload): `git-operator` (so its commit and push proof lines never applied), `debugger`, `docs-maintainer`, `progress-tracker`, `planner`, `researcher`, `mcp-runner`. Each now preloads its main skill with `skills:`; optional skills (`library-docs`, `media`, `browser`) are read through `rig-skill-dir` when needed. A scan test keeps it that way.
* **`rig-init --plan` warns about kept files.** A kept `CLAUDE.md` that refers to paths the migration moves (a 1.x `CLAUDE.md` lists the 1.x rules files), and a kept skill named like a plugin skill (`rig:<name>`, listed twice by Claude Code). Warnings only; they show in `--plan`, `--plan --json` (`warnings`) and the confirmation prompt.

### Docs

* Rules layout: how core rules reach sessions and subagents in the plugin. Migration guide: the new warnings and the `CLAUDE.md` edit. Guards: `rig-init-destructive-verbs` asks even when a command only mentions an apply verb (on purpose).

## 2.0.0 (2026-11-09)

Rig ships as a Claude Code plugin. Install it from the marketplace instead of copying files. Existing 1.x installs must be migrated. Read the Breaking list and the migration table before you update.

### Breaking

* **Plugin, not a file copy.** Rig is installed with `/plugin marketplace add hoadh/rig` and `/plugin install rig@rig-marketplace`. The file installer is retired: `scripts/install-kit-from-local-repo.cjs` only prints these steps, `scripts/install-kit/` and `npm run kit:install` are gone, and no `.claude/metadata.json` is written. 1.x stays on `release/1.x` (tag `v1.1.0`).
* **Claude Code 2.1.292 or newer** is required. `rig-init` warns below it.
* **1.x copies make hooks run twice.** A plugin copy yields to a 1.x global or project hook registration, and `session-init` asks you to migrate. Run `rig-init --plan`, then `rig-init --migrate` (see the how-to).
* **Settings that a plugin cannot ship** are applied by the user's terminal: `statusLine` through `rig-init --runtime`, and the secret-file `ask` and dependency `deny` rules through `rig-init --permissions`.
* **Hook state and logs** move to `CLAUDE_PLUGIN_DATA` (`logs/hook-log.jsonl`, `state/`). Shared session files stay in the OS temp dir.
* **Remote worker protocol 2.** The worker runs from `~/.claude/rig/runtime/remote/worker.cjs`. Orchestrator and worker must share a major version; a mismatch or an unknown version is refused. Re-run `rig-init --runtime` on each worker.
* **Python venv** for the `rig-python` entrypoint lives at `~/.claude/rig/venv` (plugin) and is built from the skills' `requirements.txt` on first use. A 1.x `skills/.venv` is left in place.
* **Skill names** have no `rig:` prefix in `SKILL.md`; Claude Code adds the namespace. `rig-plan` and `rig-debug` are now `plan` and `debug`.
* **Antigravity output** changes. `.agent/rules/` holds `core-rules.md` and the concept mapping only; `.agent/scripts/` gains `validate-docs`, `docs-diataxis-layout` and `migrate-docs`; `rig-set-active-plan` and `rig-resolve-env` have no `.agent/` form; `GEMINI.md` is generated from the plugin core rules and `CLAUDE.md`. Claude Code-only frontmatter keys are stripped. The sync fails when a Claude Code-only reference survives.
* **Release packaging** (`scripts/prepare-release-assets.cjs`, `scripts/generate-release-manifest.cjs`, the release zip) is removed. `scripts/release-plugin.cjs` tags a release and pins the marketplace entry to the tag and commit.
* **Plan 1427 items are not in 2.0:** installer dedupe and the optional skill packs. Every skill ships in the plugin.

### Migration

| 1.x | 2.x |
|---|---|
| `node scripts/install-kit-from-local-repo.cjs --global` or `--dir <project>` | `/plugin marketplace add hoadh/rig`, `/plugin install rig@rig-marketplace`, then `rig-init --migrate` if 1.x files exist |
| `npm run kit:install` | Removed. Use the plugin install above |
| `~/.claude/skills/*`, `.claude/skills/*` | Plugin skills, `/rig:<name>`. Not copied |
| `.claude/hooks/*.cjs` and their `settings.json` entries | `hooks/hooks.json` in the plugin. `rig-init --migrate` removes the 1.x entries (kept in the backup) |
| `.claude/statusline.cjs` and `statusLine` | `~/.claude/rig/runtime/statusline.cjs` through `rig-init --runtime` |
| `.claude/rules/*.md` | `plugins/rig/rules/core-rules.md`, injected at session start |
| `.claude/metadata.json` | `plugins/rig/.claude-plugin/plugin.json` |
| `skills/rig-plan`, `skills/rig-debug` | Skills `plan` and `debug` (`/rig:plan`, `/rig:debug`) |
| `node .claude/skills/remote/scripts/remote.cjs` | `rig-remote` |
| `.claude/skills/*/scripts/*.py` with `python` | `rig-python <script>` |
| `~/.claude/hooks/.logs/hook-log.jsonl` | `$CLAUDE_PLUGIN_DATA/logs/hook-log.jsonl` |
| `skills/.venv` | `~/.claude/rig/venv`; the old venv stays |
| `.rig.json`, `.env` files, your own hooks, skills and agents | Unchanged. Kept by the migration |
| Rig 1.x, stay on it | Branch `release/1.x`, tag `v1.1.0` |

### Added

* **Plugin** `plugins/rig/` with manifest, `hooks/hooks.json`, 32 skills (new `setup`), 14 agents, and marketplace `rig-marketplace` (`.claude-plugin/marketplace.json`).
* **`bin/` entrypoints** (14): `rig-browser`, `rig-classify-doc`, `rig-init`, `rig-markdown-viewer`, `rig-mcp`, `rig-migrate-docs`, `rig-python`, `rig-remote`, `rig-resolve-env`, `rig-set-active-plan`, `rig-skill-dir`, `rig-ui-search`, `rig-validate-docs`, `rig-worktree`. They run from the Bash tool PATH.
* **`rig-init`**: `--plan [--json]`, `--migrate [--global|--project <dir>]`, `--resume`, `--restore <dir>`, `--permissions`, `--runtime`, `--deps`. Apply verbs run only in a terminal, outside Claude Code, after a `y/N`. Migration is journaled: backups in `~/.claude/rig-backups/` with a standalone `restore.cjs`, interrupted runs resume, and restore never overwrites a file.
* **`/rig:setup`**: previews `rig-init --plan` and prints the terminal commands. It never applies anything.
* **Runtime copy** `~/.claude/rig/runtime/` (statusline, remote worker), refreshed at session start.
* **Guard**: the Bash guard asks before a command runs `rig-init` apply verbs or a backup's `restore.cjs`.
* **CI**: `plugin-validate.yml` runs `claude plugin validate --strict` on the 2.1.292 floor and on latest, and a PR check requires a greater plugin version for changes under `plugins/rig/`.

### Changed

* **Hooks**: `session-init` returns its context as JSON `additionalContext`. In plugin mode it appends `rules/core-rules.md`, capped with the rest of the context at 10,000 characters.
* **Secret-file guard**: the built-in fallback list covers the full `Read(...)` ask list, because a plugin cannot ship `permissions.ask`.
* **Remote**: hints point at `rig-init --runtime`; the worker reports `runtime-incomplete` when its runtime copy has no `VERSION`.

### Fixes since the first beta

* **Restore works when HOME is reached through a symlink.** On macOS (`/tmp` is `/private/tmp`) restore refused its own backup because it compared the recorded real path with the unresolved `$HOME`. It now compares real paths, as `--resume` does. Backups made by a 2.0 beta restore with `rig-init --restore <backup dir>` from 2.0.0.
* **`rig-init --plan` shows an interrupted migration.** After a migration that left a busy file in place (Windows, open statusline), the plan hid the pending backup. It now names it and `--migrate --resume`. Backup paths print with native separators.
* **No Node `DEP0190` warning on Windows** from the Claude Code version check.
* **One version source.** The marketplace entry no longer repeats the plugin version; `plugin.json` is the only one.
* **Beta install command.** `release-plugin.cjs` prints the marketplace add command for the branch that carries the pin.
* **macOS test flake** in the `rig:remote` hung-git test fixed.

### Docs

* [Release Rig](docs/how-to/release-rig.md): the release process step by step.
* [Update](docs/how-to/install-and-update-rig.md#update): `claude plugin update rig@rig-marketplace` is the whole update (it refreshes the marketplace); what stays, what to rerun.
* [Update the workers](docs/how-to/run-plan-across-machines.md#9-update-the-workers): bring `rig:remote` workers to the orchestrator's version and confirm with `doctor`.

### Verified

Installed from GitHub, updated beta to beta, and run through the 1.x migration and restore round trip on Linux (Ubuntu 24.04), Windows 11 (cmd, PowerShell, Git Bash; locked-file migration and resume) and macOS 26. `rig:remote` from Linux to a Windows worker (`doctor`, `run`).

## 1.1.0 (2026-11-06)

### Features

* **CI:** `.github/workflows/ci.yml` runs on push and pull request to `main`: `npm run lint`, `npm test` on Ubuntu, Windows and macOS, eval tier 1 (`bun scripts/eval/run.ts 1`), and pytest for the four Python skill suites. `npm test` discovers every `*.test.cjs` and `*.test.js` under `.claude/` and `scripts/`, prints passed, failed and skipped counts, and lists each skipped file with its reason.
* **lint:** `npm run lint` runs ESLint 10 with a flat config (`eslint.config.mjs`). It was a placeholder that always passed. Lint fixes in hooks, scripts and skills change no behavior.
* **hooks:** `bash-safety-guard` asks before a Bash command reads or copies a secret file (the `Read(...)` ask list in `settings.json`: `.env*`, keys, credentials). Templates such as `.env.example` pass. Ask only, never deny. Switch: `bashSafetyGuard.rules.secretFileRead` in the global `.rig.json`. Limits: [how-to](docs/how-to/configure-verification-and-safety-guards.md).
* **rules:** workflow size tiers (trivial, standard, large) in `primary-workflow.md`, decided in [ADR 0003](docs/explanation/decisions/0003-workflow-size-tiers.md). Trivial work runs without subagents.
* **benchmark:** `scripts/benchmark/` harness (`npm run bench`, `bench:verify`, `bench:report`) compares Claude Code with and without Rig on six fixed tasks, judged by hidden tests. No results published yet.
* **rig:remote worker setup:** `remote.cjs register <id> --ssh --os --repo ...` adds one validated registry entry (atomic write, secret keys rejected). `remote.cjs setup <id...>` prepares stage 1 on each worker: ssh/node/claude probe, Rig protocol check, creation of the dedicated clone from the orchestrator's origin (credentials stripped), baseline recording (`--accept-existing-clone` for clones made by hand) and git identity (`--git-name/--git-email`), then `doctor`. New worker command `prepare`. Guided flow in `references/worker-setup-guide.md`.
* **rig:remote doctor:** new `baseline` check (missing, mismatched or quarantined clone), and a `fix:` line with a concrete next step under every failed or warned check.
* **rig:remote machine-id check:** `info` reports the worker's `machine`. `setup` and `doctor` check `machine-id`: a mismatch with the registry id fails and stops setup before the clone is created; an older worker without the field warns. The `fix:` line shows how to set `RIG_MACHINE` (`~/.zshenv`, `~/.bashrc`, `setx`) or rename the registry key.
* **rig:remote several projects per machine:** the registry takes an optional `repos` map (`{"<normalized origin>": "<clone path>"}`), so one machine holds a clone per project. `register <id> --repo <p>` run in a project adds its clone. A project missing from an existing map fails with `no-clone` (exit 2) and a `register` hint. `machines --json` reports `hasClone`; `doctor` flags a project without a clone. Rig builds without this change reject `repos`: delete the key to roll back.
* **rig:remote per-clone lock:** one agent run and one test run per clone (was per machine), so two projects on one worker run in parallel. A second run on the same clone is refused `busy`.

* **hooks:** `verify-completion-guard` (Stop). When code was edited and no passing test, build, typecheck or lint command ran after the last edit, it nudges (`verifyGuard.mode: remind`, default) or blocks (`block`, max 2 per turn, `Verification skipped: <reason>` line lets through). Off in headless runs and for `rig:remote` agents (`RIG_VERIFY_GUARD_MODE=off`). A project may only raise the mode; `extraCommandPatterns` and the hook toggle are global only.
* **hooks:** `bash-safety-guard` (PreToolUse, `Bash`). Denies or asks on `sed -i`/`perl -i` of a symlink and on risky `pkill` (self-matching `-f`, broad kills, common names). Per-rule switches `bashSafetyGuard.rules.*` and `hooks.bash-safety-guard` are read from the global `.rig.json` only.
* **plans:** optional `## Pending Live Verification` section (`LIVE:` / `LIVE(blocking):` items). A phase with open items stays `In Progress`; evidence is recorded as a pointer. `/loop` template in the new how-to.
* **docs:** how-tos for the guards and for the response language.

### Removed

* **skills:** `sequential-thinking` (use extended thinking) and the Stop notification hooks `.claude/hooks/notifications/` (never wired by default; use the built-in `PushNotification` tool). Callers in `fix`, `test`, `brainstorm`, `rig-plan`, agents, installers, CI and docs were updated. The installer deletes the old files on re-install.
* **output styles:** `.claude/output-styles/coding-level-*.md` and the `codingLevel` setting (`.rig.json`, schema, session-init injection). Use the built-in `/output-style` (Explanatory, Learning, custom).
* **team:** stale Agent Teams reference pages that described `TeamCreate`/`TeamDelete`.
* **rules:** `.claude/rules/development-rules.md`, `documentation-management.md`, `orchestration-protocol.md`, `primary-workflow.md` and `team-coordination-rules.md`. Their content moved to `core-rules.md` and skill references (see Changed).
* **agent tools:** `Task` tool references (now the `Agent` tool), `MultiEdit`, `LS`, `BashOutput`, `KillBash` removed from agent and skill instructions.
* **planning:** `hydration-workflow.md`. Plans are no longer copied into tasks at session start; the next session resumes from the unchecked `[ ]` items.
* **settings:** `.rig.json` `codingLevel` is ignored and was removed from the schema.

### Changed (skills)

* **thin wrappers:** `worktree` (standalone repos use `claude --worktree`, `EnterWorktree`, `worktree.baseRef`, `.worktreeinclude`; the script keeps monorepo project selection; example template excludes `.env`), `explore` (built-in Explore agent, Gemini `ext` kept) and `code-review` (built-in `/code-review` plus the red-team pass and `codebase` scans) each keep a SKILL.md of at most 2.5 KB.
* **team:** rewritten for current Agent Teams: no `TeamCreate`/`TeamDelete`, teammates spawned with the Agent tool `name` and `SendMessage`, needs `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, no pinned model.
* **tests:** `removed-features-reference-scan.test.cjs` fails when removed features are referenced again.

### Changed

* **rules layout:** `.claude/rules/core-rules.md` (1,702 bytes, capped at 1,800) is the only always-loaded rules file. Task-specific sections moved to the `implement`, `rig-plan`, `docs`, `team` and `remote` skill references. Map: [rules layout](docs/explanation/rules-layout.md). Static always-loaded text (CLAUDE.md, rules, agent and skill descriptions) fell from 35.1 KB to 9.6 KB.
* **UserPromptSubmit:** the full `## Rig Session` block is injected on the first prompt, when the active plan changes or when the git branch changes. Other prompts get a one-line `Now:` status. Naming uses `{now}`.
* **subagents:** `subagent.injectCoreRules` (`.rig.json`, default `false`) appends `core-rules.md` to every subagent's SubagentStart context. Claude Code already loads `.claude/rules/*.md` into subagents, so enable it only for installs without a rules folder.
* **descriptions:** agent descriptions capped at 300 characters, skill descriptions at 250 (enforced by a budget test).
* **Tasks API:** optional. `progress` reads phase files and reconciles tasks only when `TaskCreate` is available.
* **agents:** `effort` and `skills` (preload) in frontmatter; `git-operator` secret rules; ui skills scoped with `paths:`.
* **rules tone:** always-loaded text (`CLAUDE.md`, `AGENTS.md`, `.claude/rules/*.md`) fell from 25.6 KB to 13.2 KB. Emphasis markers (`MANDATORY`, `NON-NEGOTIABLE`, `NO EXCEPTIONS`) are gone; each hard rule states its reason. Tier 1 eval fails if they return. The 500-line limit is a guideline with exemptions for data, generated and test files.
* **primary workflow:** "plan first for everything" is replaced by the size tiers. The main agent does the work; subagents are used for isolation, parallelism or independent review.
* **docs:** install Rig once, globally or per project. Both installs load the rules twice.
* **Antigravity:** `.agent/` and `GEMINI.md` regenerated from the tier and tone rules.
* **git push proof:** `git-operator`, `git` and `pr` report `✓ pushed` only when `HEAD` equals the remote ref after the push, `nothing to commit` on a clean tree, and `✗ push NOT confirmed` otherwise.
* **debug reports:** `debugger` reports separate `## Confirmed` (with evidence) from `## Hypotheses` (with a confirm or rule-out command).
* **rules:** privileged steps are handed over as one runnable block; SSH users resolve through `ssh -G` and production hosts are read-only; only chat replies follow the user's language (`language` setting).
* **rig:remote busy markers:** `agent.busy` and `test.busy` are replaced by `agent-<cloneHash>.busy` and `test-<cloneHash>.busy`. A live legacy marker is still honored; stale files from either version can be deleted.

### Fixes

* **hooks:** plugin-prefixed agent types (`rig:tester`) are normalized to `tester` wherever hooks key on the agent type.
* **hooks:** `subagent.agents.*.contextPrefix` now takes effect in SubagentStart.
* **rig:remote:** the owns-denylist covers `plugins/*/**`, `.claude-plugin`, `hooks.json` and `.worktreeinclude`.
* **line endings:** `.gitattributes` pins LF for `.cjs`, `.mjs` and `bin` files.
* **installer:** retired rule and output-style files are copied to `<name>.md.bak` before removal. A retired hook file stays while a settings file still runs it.
* **rig:remote:** `stripUrlCredentials` no longer leaks the tail of a password that contains a raw `@` (`https://u:p@ss@host`), and keeps the user of `ssh://user:pw@host` (drops only the password).
* **hooks:** `RIG_REPORTS_PATH` and `RIG_PLANS_PATH` were double-rooted when a session plan or an absolute `paths.plans` was used, on all platforms. `RIG_REPORTS_PATH` no longer has a trailing separator.
* **hooks:** false "Subdirectory mode" banner on Windows (paths are compared case-insensitively there).
* **hooks:** `subagent-init` double-rooted absolute `paths.plans` and `paths.docs`.
* **rig:remote:** on win32 the agent is killed only when its pid identity (process StartTime) matches the recorded one. If the identity cannot be read, the guard refuses to kill.
* **rig:remote:** the supervisor no longer runs `taskkill` on an exited child's pid, which Windows may already have reused.
* **installer:** retired hooks and files (`scout-block`, `privacy-block`, `descriptive-name`, ...) are now removed from existing installs.
* **skills:** markdown-viewer PID files live in `os.tmpdir()` on Windows. `shadcn_add` finds `npx.cmd`, validates component names and accepts `@scope/name`. `create-skill` `run_eval` works on Windows and sends the query via stdin, which closes a cmd.exe injection through `claude.CMD`. UTF-8 output on piped stdout.
* **install:** `install.sh` on Windows redirects to `install.ps1`. The kit installer's `--install-skills` runs `install.ps1` on win32.
* **line endings:** `.gitattributes` pins LF for `*.sh` and `ui-design` data. This fixes `validate_data.py` on Windows clones.
* **docs:** agent and skill instructions give Windows-safe commands.
* **rig:remote:** a valid `.rig/<dir>` worktree was rejected as "exists but is not a worktree" on Windows when the repo path held an 8.3 short name (`RUNNER~1`). Paths are now compared with `fs.realpathSync.native`.
* **hooks:** the Bash tokenizer resolves an absolute `cd` target the same way as a relative one (native form on Windows).
* **tests:** all node suites pass in CI on Ubuntu, macOS and Windows (first full run: 1 macOS and 11 Windows files failed). Fixes cover tmp-path realpath (`/private/var`, 8.3 names), CRLF checkouts, path separators, a `git.cmd` fake git, and `/tmp` and `/etc/passwd` literals. The `rig:remote` test harness prints full assertion diffs.

### Migration from 1.0.x

| If you | Do |
|--------|----|
| Used `sequential-thinking` | Use extended thinking (built in). |
| Relied on Stop notifications (`hooks/notifications/`) | Use the built-in `PushNotification` tool or your own `Stop` hook. |
| Used a coding level (`codingLevel`, `coding-level-*` styles) | Ignored now. Use the built-in `/output-style` (Explanatory, Learning or custom). |
| Edited a removed rule file | Re-install keeps it as `<name>.md.bak`. Port the edits to `core-rules.md` or the skill reference that now holds the section. |
| Installed Rig globally and into a project | Keep one. Both load the rules twice. Remove the copy you do not want by hand. |
| Run subagents in an install without a rules folder | Set `subagent.injectCoreRules: true` in `.rig.json`. |
| Used `worktree` on a standalone repo | Use native `claude --worktree` or `EnterWorktree`. Monorepo selection still uses the script. `.worktreeinclude` no longer copies `.env` by default; copy `references/worktreeinclude-example` if you need it. |
| Used `/rig:team` with `TeamCreate` | No explicit team step. Set `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` and spawn named teammates with the Agent tool. |

## 1.0.0 (2026-10-17)

First release of Rig, an Agentic-Driven Development toolkit for Claude Code.

### Features

* **Agents:** 14 subagents in `.claude/agents/` for planning, research, implementation, testing, review, debugging, docs and git. They hand work to each other through files in `plans/` and `plans/reports/`.
* **Skills:** 32 skills in `.claude/skills/`, 27 as `/rig:*` slash commands (`/rig:plan`, `/rig:implement`, `/rig:fix`, `/rig:test`, `/rig:code-review`, `/rig:pr`, `/rig:docs`, ...) and 5 internal helpers (`sequential-thinking`, `problem-solving`, `context-engineering`, `project-organization`, `mermaidjs-v11`).
* **Hooks:** four hooks (`session-init`, `subagent-init`, `team-context-inject`, `dev-rules-reminder`) inject only dynamic facts: datetime, paths, active plan and naming pattern.
* **Native Claude Code features:** sensitive files use `permissions.ask` rules (`Read`/`Edit` of `.env*`, keys, `*.pem`, credentials; `.env.example` allowed), heavy directories use `permissions.deny` (`node_modules`, `.venv`, `__pycache__`, `.next`, `.nuxt`, `coverage`), the statusline reads `rate_limits` from stdin, and file naming is a rule in `.claude/rules/development-rules.md`.
* **Multi-machine orchestration (`rig:remote`):** runs plan phases and test commands on macOS, Windows and Linux workers over ssh, with git as the only data channel. Plan phases can set `machine`, `owns`, `dependsOn`, `reviewedSha` and `reviewScore`. `/rig:plan` reads the machine registry (`~/.claude/rig-machines.json`) and asks which machines to use. See [ADR 0002](docs/explanation/decisions/0002-multi-machine-remote-orchestration.md) and [how-to](docs/how-to/run-plan-across-machines.md).
* **Docs:** Diataxis layout (`docs/`), `/rig:docs` with a `restructure` migrator and a layout-aware validator.
* **UI:** `ui-styling` targets Tailwind CSS v4 (CSS entry file with `@theme`, oklch shadcn/ui theming); `ui-design` ships the style, palette and stack data.
* **create-skill:** description optimizer runs through `claude -p` with the session auth and enforces the 1024-character description limit.
* **Antigravity:** `node scripts/sync-antigravity-agent-dir.cjs` generates `.agent/` and `GEMINI.md` from `.claude/` and `CLAUDE.md`. CI (`antigravity-sync-check.yml`) fails when they drift. `rig:remote` and `rig:team` are Claude Code only.
* **Installer:** `scripts/install-kit-from-local-repo.cjs` installs into a project or `~/.claude`, merges `settings.json` hooks and `permissions`, and removes retired kit files from existing installs.
* **Release:** GitHub Releases with `rig.zip`, built by `scripts/prepare-release-assets.cjs`; `npm test` runs every hook test file.
