---
"@n-dx/llm-client": patch
---

On Windows, a timed-out or aborted command that had already exited while processes it started kept its output open is now reported as possibly leaving them running, instead of as a full stop.

The tree kill's result carries `exitedWithOutputOpen` and is not `complete`, so callers warn. Nothing is found or stopped yet: Windows has no process group to probe, and `taskkill /T` cannot reach the descendants of a pid that has exited.
