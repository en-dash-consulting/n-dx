---
"@n-dx/llm-client": patch
---

The credential store's takeover tests mark a lock dead with a PID no process can hold, so they no longer fail on Windows CI. This changes only tests: a real lock whose holder died and whose PID was reused by another process still makes writers wait out the lock timeout, and that is tracked as a follow-up.

The tests used the PID of a child that had just exited. Windows recycles a freed PID quickly, so the "dead" holder could read as live and every writer waited out the lock timeout. The writers in both cross-process tests (two writers, and ten taking over a dead lock) also get a 45 s lock budget, since the lock is not fair and each Windows write spawns icacls. A new unit test shows that when a writer's release fails and its lock outlives it, the other writers take the lock over within their budget.
