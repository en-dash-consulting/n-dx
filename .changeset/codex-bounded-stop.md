---
"@n-dx/llm-client": patch
---

A Codex call that reaches its time limit or is interrupted now ends within a few seconds, even when `codex` ignores the stop signal.

Before, n-dx asked `codex` to stop once and then waited until it ended by itself, which could hold a whole `ndx work` run. It now stops `codex` and the processes it started, by force after about two seconds. On both the Codex and the Claude CLI, a call also no longer waits for a process the CLI left running in the background.
