---
"@n-dx/desktop": patch
---

The `ndx` inside n-dx Desktop runs short commands faster: `ndx status` takes about half the time it did.

The app's built-in rex and hench each start from one bundle instead of hundreds of separate modules, and a project's PRD files are read in parallel. Command behaviour and output are unchanged.
