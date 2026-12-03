---
"@n-dx/core": patch
---

`ndx sv analyze --fast`, `ndx sourcevision analyze --fast` and `ndx plan --no-llm` no longer check the npm registry for a newer n-dx, so every form of the static-only scan makes no network request.

`ndx analyze --fast` and `ndx init --no-llm` already skipped the check; the delegated `sv`/`sourcevision` form and `plan --no-llm`, which runs sourcevision with `--fast`, now match them.
