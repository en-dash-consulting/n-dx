---
"@n-dx/core": patch
"@n-dx/web": patch
---

A dashboard published with `ndx export` now reads its feature toggles: `api/features.json` has the shape the viewer reads, and every feature that needs a server is off.

Before, the file had a shape the viewer did not read, so every toggle fell back to its built-in default. Now only the token budget display, which reads pre-rendered data, keeps the project's stored value; the Sidecar, Ask, Draft with the model, Ready next, branch health and the run verdict banner are off in a published dashboard. `ndx export` reads the toggles through the web package's new `n-dx-web features [dir] [--static-export]` command, which prints them as JSON.
