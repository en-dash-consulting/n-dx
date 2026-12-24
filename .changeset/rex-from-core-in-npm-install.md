---
"@n-dx/sourcevision": patch
"@n-dx/core": patch
---

`ndx` runs its own rex when your project depends on a different `@n-dx/rex` version.

In an npm install, a project's direct `@n-dx/rex` is hoisted beside core and core's own copy is nested under `@n-dx/core/node_modules`. Sourcevision, when launched by `ndx`, and the PRD status read by `ndx pair-programming` used the hoisted copy. Both now resolve `@n-dx/rex` from core first, as do core's own `sv` and `sourcevision` commands. `@n-dx/sourcevision` installed without core still uses the rex beside it.
