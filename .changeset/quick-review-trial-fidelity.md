---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

Quick reviewers now run the way the trials did, and git settings no longer change or hide the diff they are shown.

On Claude, the reviewer instructions are the system prompt and the message holds only the task and the diff, so Claude Code's own system prompt no longer tells a reviewer it has tools; one reviewer had looped on invented commands until it ran out of output. No session is saved, so the diff is not left on disk. Codex still gets the two together.

`color.ui`, `diff.external`, `diff.noprefix`, `diff.mnemonicPrefix`, `diff.relative` and `diff.submodule` no longer change the reviewers' diff, and file names come from git's NUL-separated listing, so a name with a space, quote or control character is read as it is. When git reports changed files whose diff cannot be read, the run says so instead of "no change to review". In a project inside a subfolder of its repository, hench's and rex's own new files are left out of the diff.

A reply with no usable report is saved to `.hench/reviews/<run-id>-quick-reviewer-<n>.txt`, and the failure line names the file. A quick review whose pre-check fails, for example on an unreadable spend ledger, is recorded as not run and the task completes.

On the Codex CLI, a call that runs past the caller's `timeoutMs` is no longer started again.
