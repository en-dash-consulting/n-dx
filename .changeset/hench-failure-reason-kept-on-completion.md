---
"@n-dx/hench": patch
---

`ndx work` no longer erases a task's failure reason that a person or the agent wrote when a later run completes the task; it clears only a reason hench itself wrote.

A completing run clears the failure reason when it matches an earlier run's verdict summary or the test-gate reason hench recorded. Run records now keep that gate reason as `gateFailureReason`. A gate reason recorded by an earlier release, whose run has no `gateFailureReason`, is recognised by its first line (that run's error) and is cleared too.
