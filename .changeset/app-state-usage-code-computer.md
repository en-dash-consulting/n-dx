---
"@n-dx/web": patch
---

Internal: `GET /api/app/state` also answers with the AIs and their plans, how the code is organized, and what n-dx runs on this computer.

The share of a week's plan is sent only when the AI recorded it itself, which today is Codex, with the moment it was recorded and the moment the week starts again. The code comes from the last analysis, with what is worth fixing and the release checklist. The computer's part has this server, the hub, running builds and the project's other copies. Each part is read on its own with a time limit, and one that is slow or cannot be read is a gap. A build's unreadable log is now a gap about `logs`, and a problem's reason is sent only when it reads as plain prose: one that looks like a command, an option or a path is left out.

The worktree reader looks at four worktrees at a time. With sixty at once, starting git held the server for seconds, also when the Worktrees page asked.
