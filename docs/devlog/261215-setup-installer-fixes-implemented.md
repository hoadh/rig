# Setup Installer Fixes Implemented (Rig 2.2.0, unreleased)

**Date**: 2026-12-15 00:35
**Severity**: Medium
**Component**: rig-init, skills installer, session-init, skill npm deps, permissions template, Antigravity generator
**Status**: Implemented on `fix/setup-installer`, not committed. Live checks open: the user's Windows `rig-init --runtime --permissions --deps` run, macOS/Linux runs, Claude Code's own plugin prune over a junction.

## What Happened

A `/rig:setup` run on Windows 11 ended `Exit: 1` although every package except Python installed. Plan 261211-2108 (red team: 17 findings, 15 accepted; validation interview) fixed the 13 issues from that log in six phases:
- Installer report tells the truth: PATH merged from the registry after winget, pnpm/repomix resolve check with the exact PATH fix, critical failures reach the error summary, no Docker check, no silent sudo.
- Skill npm deps (browser, mcp, markdown-viewer) moved out of the plugin dir to `~/.claude/rig/deps/<skill>/<lock hash>/`, installed with `npm ci --ignore-scripts` from committed lockfiles and linked (junction / symlink) at every session start.
- `rig-init --deps` drives everything from Node: one question, an optional winget Python 3.12 (user scope), the installer with `-Y`, skill deps, the venv. Exit 3 = partly done. Apply verbs combine.
- Permissions: `Edit` twins for every secret rule; `node_modules`/`coverage` read = ask, edit = deny; the two 2.1.0 deny rules are removed only after a separate, default-N question.

## Impact

- Plugin updates no longer wipe skill deps while the lockfile is unchanged.
- Browser skill needs Node.js 22.12+ (puppeteer 26 + sharp 0.35, chosen because 24/0.33-0.34 still had high audit findings).
- Plugin installs keep installer state in `~/.claude/rig/install/`; the Antigravity copy keeps the in-place behavior.

## Technical Details

- **Junction spike first (Gate 0):** Node `rm`, PS 5.1 `Remove-Item`, `rmdir /s`, `rm -rf` and .NET all removed a junction without touching its target. `renameSync` over an existing junction fails with EPERM, so replacement unlinks first. ESM ignores `NODE_PATH`, hence a `node_modules` link next to the scripts.
- **puppeteer 26:** `executablePath()` is async; the import check awaited nothing and called the browser missing.
- **Node DEP0190:** on Windows npm runs as one shell string with no args array.
- **Antigravity generator on Windows:** with `core.autocrlf` the sources are CRLF, and the section drop and title strip only matched LF, so `--check` failed on a clean `main` too. The generator now reads text as LF.
- **Review (7/10) caught:** `gc` could delete the hash it had just installed when `CLAUDE_CONFIG_DIR` held the current copy; a root outside the plugin cache reported `[OK]` with no link. Both fixed and tested.

## Lessons Learned

- A spike on the riskiest assumption (junction safety) before Phase 3 settled plan B in an hour.
- Windows checkouts expose CRLF assumptions in text generators; normalize at read time, not per rule.
- `npm audit` after a version bump: the first "fixed" pair still had high findings.

## Next Steps

- User runs `rig-init --runtime --permissions --deps` in a terminal on this machine; macOS/Linux runs (no remote machine registered, WSL has no distro).
- Pre-existing, out of scope: `rig-version-compat.test.cjs` fails on Windows (`\\?\` path in `copyRuntime`).
