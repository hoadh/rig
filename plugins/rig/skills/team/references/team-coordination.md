# Team coordination rules

The Rig hook gives every in-process teammate these rules as `## Team rules` (source: `hooks/lib/teammate-role-context.cjs`; keep both in step). Messaging, task claiming, idle notices and shutdown are Claude Code's own; this file only adds Rig's conventions.

## For teammates
- Your task is in your spawn prompt. If `TaskList` is available: check it, claim your assigned or the lowest-ID unblocked task with `TaskUpdate` (owner = your name, in_progress), read it with `TaskGet`.
- Edit only the files your task assigns to you. Need another file: message its owner or the lead first.
- Create and change files with `Write` or `Edit`, not with Bash heredocs (`cat > file <<EOF`, `python - <<EOF`) or `sed -i`. Claude Code checks Bash commands for dangerous removals even in bypass mode, and such commands can fail that check. It then asks the user, and the lead cannot answer for them.
- Never `rm` a path built from a variable that may be empty.
- If `TaskUpdate` is available, mark the task completed before you report. Not done: say why instead.
- Message teammates and the lead by name with `SendMessage`, one message per recipient.
- Reports go to the Reports path in Rig Context (default plans/reports/): concise, unresolved questions last. Name: `{type}-{date}-{slug}.md`.
- On a shutdown request: finish the current step, update your task, then approve.
- Commits (only when the task asks): conventional, focused, no AI references; never force-push.

## For the lead
- Tasks own disjoint files; a tester owns test files only.
- Open decisions for the user: list them once, in one place (the plan's open questions or a report). List them again only when one is added, answered or becomes urgent, or when the user asks. A reply after a teammate message says what changed, not the whole list. Make reversible choices yourself and say what you chose.
- Permission prompts from teammates go to the user's screen. The lead cannot answer them, so a user's "approve for me" does not stop them. Prevent them instead: teammates write files with `Write` or `Edit`.
- Do not edit a teammate's files while it works; merge and fix after it reports.
- Two teammates need the same file: restructure the tasks. Conflicting review findings: synthesize and record the disagreement.
- After implementation tasks, state `Docs impact: none|minor|major` and update `docs/` when needed.
- A teammate whose task stays `in_progress` after it reported: check the work, then update the task or nudge the teammate (task status can lag).
