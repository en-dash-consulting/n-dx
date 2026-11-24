---
"@n-dx/sourcevision": patch
---

`sv analyze --deep` runs the root analysis with the root's own settings again, including `sourcevision.jev.requestByteCeiling`, after the sub-package analyses.

Each nested sub-package analysis re-pointed the process-wide LLM config, project directory, judgment, rerun and rule caches, and Jev request byte ceiling at that sub-package, and the root's phases then ran with the last sub-package's values. The root's settings are now re-applied before its phases.
