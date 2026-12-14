---
name: setup
description: "Set up Rig after installing the plugin: preview the runtime, permissions and dependencies, then print the terminal commands to apply them. Use after installing or updating Rig."
argument-hint: ""
disable-model-invocation: true
metadata:
  author: rig
  version: "2.1.0"
---

# Rig Setup

Plan only. This skill previews what `rig-init` would change and prints the commands. It never applies anything: applying changes the user's Claude Code configuration, so `rig-init` refuses inside a session and asks y/N in a terminal. Do not try to work around that (no pty tricks, no env changes, no editing settings files directly).

## Step 1: Preview

```bash
rig-init --plan --json
```

If `rig-init` is not found, the plugin's `bin/` is not on PATH yet: tell the user to restart Claude Code, then stop.

In the user's own terminal `rig-init` is not on PATH (Claude Code adds the plugin `bin/` only for its Bash tool). Whenever you print a command for the user to run, write it as `node "${CLAUDE_PLUGIN_ROOT}/bin/rig-init" <verb>` with the absolute path shown here, never a bare `rig-init`.

The JSON has `claudeCode` (version check), `permissions` (`needed`), `runtime` (`installedVersion`, `statusLine`) and `pendingMigrations` (`dir`, `kind`, `root` of each 2.0.x migration that never finished and was not restored).

## Step 2: Show the groups

Summarize in one short block per group that has something to do:

| Group | Command | What it does |
|---|---|---|
| Runtime + statusline | `rig-init --runtime` | Copies the statusline and remote worker to `~/.claude/rig/runtime` and points `statusLine` at it. A statusline you set yourself stays. |
| Permissions | `rig-init --permissions` | Adds ask rules for reading and editing secrets (`.env`, keys) and for reading `node_modules`/`coverage`, and deny rules for other build dirs and for editing dependency output, to `~/.claude/settings.json`. Removes nothing unless the user also says yes to dropping the two 2.1.0 `Read` deny rules this version replaces (separate question, default no). |
| Dependencies (optional) | `rig-init --deps` | Installs ffmpeg/imagemagick and pnpm/repomix (skills installer, no sudo), the npm deps of browser, mcp and markdown-viewer from their lockfiles into `~/.claude/rig/deps` (linked at session start, kept across plugin updates), and the Python venv `~/.claude/rig/venv`. Asks once; on Windows without Python it also asks whether to install Python 3.12 with winget. Exit 3 = partly done (Python or skill deps missing). |

Mention, from the plan: a `claudeCode.status` of `old` (needs Claude Code 2.1.292+), and any `pendingMigrations` entry. Rig 2.1 cannot finish those: the user either finishes the migration with Rig 2.0.10 or undoes it with `node <dir>/restore.cjs` (see `docs/how-to/migrate-from-rig-1x.md` in the Rig repo). Rig 1.x files are not supported since 2.1.0; `rig-init` has no migration verbs any more.

If permissions and runtime are already set and nothing is pending, say Rig is set up and stop.

## Step 3: Ask which to apply

Use AskUserQuestion (multi-select) over the groups that apply. Include "Show me the plan details only" so declining is easy.

## Step 4: Print the command

For the chosen groups, print ONE command with every chosen verb (they run in the order runtime, permissions, deps), e.g. `node "${CLAUDE_PLUGIN_ROOT}/bin/rig-init" --runtime --permissions --deps` with the absolute path, and say:

- Run it in a terminal OUTSIDE Claude Code. Each step shows what changes and asks `[y/N]`.
- After `--runtime`, start a new Claude Code session so the statusline uses the runtime copy.

Then stop. Do not run any `rig-init` verb except `--plan`.
