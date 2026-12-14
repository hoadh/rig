# Install and Update Rig

Rig 2.x is a Claude Code plugin. Install it from the marketplace inside Claude Code, then run a few setup verbs in a terminal. Coming from Rig 1.x? Read [Migrate from Rig 1.x](./migrate-from-rig-1x.md) first. The migration runs on Rig 2.0.10, not in 2.1.

First time? Follow [Getting started](../tutorials/getting-started.md) instead.

**Requirements**

- Claude Code **2.1.292 or newer** (`claude --version`). Older versions cannot run `plugin install --marketplace`. `rig-init` warns below this floor.
- Node.js 18 or newer (the `bin/` entrypoints and hooks run on Node). The browser skill needs Node.js **22.12 or newer** (puppeteer 26).
- Git.
- macOS 10.15+, Ubuntu 20.04+ / Debian 10+, or Windows 10+ (Git for Windows, or WSL).

## Install

1. In Claude Code, add the marketplace and install the plugin:

   ```text
   /plugin marketplace add hoadh/rig
   /plugin install rig@rig-marketplace
   ```

2. Restart Claude Code (or start a new session) so the hooks and `bin/` entrypoints load.

3. Run `/rig:setup`. It previews what Rig would change on this machine and prints the terminal commands for the rest. It never applies anything itself.

4. Apply the groups you need in a terminal, outside Claude Code (see [Setup verbs](#setup-verbs)).

The plugin is per user and works in every project. There is no per-project copy to keep in sync.

### Install a beta

A beta is tagged on a pre-release branch before it reaches `main`. The release pins the marketplace in the commit after the tag, so add the marketplace from that branch (the release script prints the exact command):

```text
/plugin marketplace add hoadh/rig#<release branch>
/plugin install rig@rig-marketplace
```

Do not add it at the tag (`hoadh/rig#v2.0.0-beta.1`): the tagged commit has the unpinned entry, and the install fails with `Subdirectory 'plugins/rig' not found`.

## Setup verbs

`rig-init` is the only command that changes your Claude Code configuration (`~/.claude`). It runs **only in a terminal, outside Claude Code**. Inside a session it refuses and prints the command to run instead. Every verb except `--plan` shows what it will change and asks `y/N`. There is no flag that skips the question.

| Command | When | What it does |
|---|---|---|
| `rig-init --plan` | any time | Read-only preview of every verb below. Also runs inside Claude Code. |
| `rig-init --runtime` | once after install | Copies the statusline and the remote worker to `~/.claude/rig/runtime` and points `statusLine` at it. A statusline you set yourself is kept. The copy also refreshes itself at each session start. |
| `rig-init --permissions` | once | Merges the reviewed `ask`/`deny` rules into `~/.claude/settings.json`. Plugins cannot ship these rules, so this is the only way they apply. Details below the table. |
| `rig-init --deps` | optional | Installs what the skills need: ffmpeg, ImageMagick, pnpm, repomix (system packages and global npm tools, no sudo), the skills' npm packages, and the Python venv. Details below the table. |
| `rig-init --migrate`, `--resume`, `--restore` | not in 2.1 | Exit with code `2`. The 1.x migration and restore run on Rig 2.0.10. See [Migrate from Rig 1.x](./migrate-from-rig-1x.md). |

Combine apply verbs in one call. They run in a fixed order (`--runtime`, `--permissions`, `--deps`), each with its own preview and `y/N`:

```bash
rig-init --runtime --permissions --deps
```

`--plan` runs alone. There is no `--yes` option.

### What `--permissions` adds

- `ask` rules: every secret file pattern is asked before a `Read` or `Edit` (`.env*`, `*.pem`, `*.key`, `id_rsa*`, credentials and secrets YAML files). Reads of `node_modules/**` and `coverage/**` are also `ask` (they were `deny` before).
- `deny` rules: `Edit` of `node_modules/**` and `coverage/**`, and `Read` of `.venv`, `venv`, `__pycache__`, `.next` and `.nuxt`.
- The rules match paths under the working directory. They do not cover Bash commands, so `cat .env` in Bash is not covered. They reduce accidents; they are not full secret coverage.
- Users of 2.1.0 get a second question, default `N`, that removes the two older `Read` deny rules for `node_modules` and `coverage`. Answer `N` if you wrote those rules yourself.

### What `--deps` does

- Asks once for the whole run. On Windows without Python and with `winget`, it asks a second time before it installs Python 3.12 for your user only.
- Runs the skills installer with `--yes`. It installs system packages and global npm tools, and uses sudo only when you run `install.sh` yourself with `--with-sudo`.
- Installs the npm packages of `browser`, `mcp` and `markdown-viewer` from their committed lockfiles into `~/.claude/rig/deps/<skill>/<lock-hash>/`. Install scripts are off; only puppeteer's browser download runs afterwards.
- Links those folders into the plugin copy (a junction on Windows, a symlink elsewhere). Every session start repeats the link, so the deps survive a plugin update when the lockfile did not change.
- Builds the Python venv at `~/.claude/rig/venv`. Set `RIG_SYSTEM_PYTHON` to an absolute interpreter path to pick the Python it uses. On Windows, per-user installs under `%LOCALAPPDATA%\Programs\Python` are found.
- Prints a warning when the npm global bin directory is not on `PATH`. It does not edit `PATH`; add the directory yourself, then open a new terminal.
- Writes installer state and errors for plugin installs to `~/.claude/rig/install/.install-error-summary.json`.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Done. PATH warnings do not change the code. |
| `1` | Error. The run stopped. |
| `2` | Refused (inside Claude Code or no terminal), bad usage, or a removed 1.x verb. |
| `3` | Partly done. With `--deps`: Python or a skill's npm deps are missing, or an optional system package failed. Fix the `[X]` lines and run `rig-init --deps` again. |

> **Finding `rig-init` in a terminal.** Claude Code puts the plugin's `bin/` on the PATH of its own Bash tool, not on your shell's PATH. So in a terminal, run it through node with its absolute path, `node "<plugin dir>/bin/rig-init" <verb>`. You do not need to find that path yourself: `/rig:setup` and every `rig-init` refusal print the exact command for your install. The `rig-init` examples in this guide are short for that command.

## What the plugin does without any setup

- Registers the hooks (session context, subagent context, prompt reminders, the Bash safety guard, and the verify-on-stop guard), the skills and the agents.
- Loads the core rules into every session at start (`SessionStart`).
- Exposes the `bin/` commands (`rig-worktree`, `rig-remote`, `rig-python`, and others) to Bash tool calls.

It does **not** set `statusLine` and does **not** add `permissions.ask` rules. Those need the setup verbs above.

## Update

Each release pins the marketplace to its tag, so you keep the version you installed until you update. To update:

1. Update the plugin, in a terminal (or with `/plugin` in Claude Code):

   ```bash
   claude plugin update rig@rig-marketplace
   ```

   It refreshes the marketplace, reads the latest release pin and installs the version that pin names. `claude plugin list` shows the installed version. (`claude plugin marketplace update rig-marketplace` refreshes the marketplace alone; you do not need it before an update.)

2. Restart Claude Code. The runtime copy in `~/.claude/rig/runtime` (statusline and remote worker) refreshes at the next session start. It never goes back to an older version.

3. If you used `--deps`, check the session start message. Rig relinks the skill npm packages at every session start. If the release changed a skill's lockfile, the message asks you to rerun `--deps`. Then run it in a terminal:

   ```bash
   rig-init --deps
   ```

   If the lockfiles did not change, nothing more is needed.

4. If you use `rig:remote`, update every worker machine too. Orchestrator and workers must run the same major version (2.x with 2.x). From the orchestrator, `rig-remote upgrade --all` updates the plugin and the runtime copy on every registered worker over ssh and checks the result (`--check` previews). Steps, checks and the manual fallback: [Update the workers](./run-plan-across-machines.md#9-update-the-workers).

What stays as it is:

- Settings that `rig-init --runtime` and `rig-init --permissions` wrote. You do not run them again.
- Hook logs and state in the plugin data directory.

Before you update to a new major version (for example 3.0), read its Breaking list in the [CHANGELOG](../../CHANGELOG.md).

## Uninstall

```bash
claude plugin uninstall rig@rig-marketplace
```

Uninstalling removes the plugin only. Files `rig-init` wrote stay until you delete them:

| Left behind | Where | Remove it |
|---|---|---|
| Statusline setting | `statusLine` in `~/.claude/settings.json` | Delete the entry first. Otherwise Claude Code runs a script that no longer exists. |
| Runtime copy, skill npm deps and Python venv | `~/.claude/rig/` (`runtime/`, `deps/`, `venv/`, `install/`) | Delete `~/.claude/rig/runtime`, `~/.claude/rig/deps` and `~/.claude/rig/venv` (and `install/` if you want the installer state gone too) after the statusline entry |
| Permission rules | `permissions` in `~/.claude/settings.json` | Remove the Rig `Read(...)`/`Edit(...)` rules by hand if you do not want them |
| Migration backups | `~/.claude/rig-backups/` | Keep until you no longer need a restore, then delete |

## Test an unreleased checkout

Load the plugin from a clone for one session, without installing it:

```bash
claude --plugin-dir ./plugins/rig
```

Do not run this alongside the marketplace install of the same plugin.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `/rig:setup` is missing | Plugin not installed, or session started before install | Check `/plugin`, restart Claude Code |
| `rig-init` refuses with a message about Claude Code | Apply verbs run only in a terminal | Open a plain terminal and run the command |
| `rig-init` warns the Claude Code version is too old | Floor is 2.1.292 | Update Claude Code, then run again |
| `rig-init --deps` exits `3` | Python or a skill's npm deps are missing, or an optional system package failed | Read the `[X]` lines in the summary, fix them, run `rig-init --deps` again |
| `pnpm` or `repomix` not found after `--deps` | The npm global bin directory is not on `PATH` | Add the directory `rig-init` printed to your user `PATH`, then open a new terminal |
| Browser skill deps do not install | Node.js older than 22.12 (puppeteer 26 requires 22.12 or newer) | Install Node.js 22.12 or newer, then rerun `rig-init --deps` |
| Hooks run twice | Rig 1.x hooks are still registered in `~/.claude/settings.json` or a project. Session start shows a warning line | Remove the 1.x hook entries, or migrate with Rig 2.0.10. See [Migrate from Rig 1.x](./migrate-from-rig-1x.md) |
| Remote worker refuses with a version message | Worker and orchestrator differ in major version | Install the same major version on both. See [Run a plan across machines](./run-plan-across-machines.md) |

## Related

- [Migrate from Rig 1.x](./migrate-from-rig-1x.md)
- [Configure the verification and safety guards](./configure-verification-and-safety-guards.md)
- [Architecture](../explanation/architecture.md), section "Plugin layout"
