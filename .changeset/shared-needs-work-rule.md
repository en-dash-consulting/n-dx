---
"@n-dx/sourcevision": patch
"@n-dx/web": patch
"@n-dx/graview": patch
"@n-dx/graview-face": patch
"@n-dx/core": patch
---

The dashboard's Analysis page and the Graview product map now mark the same zones as needing work, so the map no longer misses zones the page flags.

Which analysis items need work, and which zones that marks, is one sourcevision rule (`deriveNeedsWork`). The dashboard reads it from `GET /api/sv/needs-work` for its Recommended fixes, its "!" zones and its "zones needing attention" counts, and `ndx graview` sets each zone's `needsWork` and `highlighted` from it. A zone a recommended fix touches at warning or above needs work on both, including a problem past the five recommended next steps, which Graview used to leave unmarked. The rule keeps the Problems, Suggestions and Architecture views' enrichment gates: below the pass a kind of finding needs (problems 3, suggestions 4, architecture findings 2, so all of them on a `--fast` analysis), its findings are not listed and mark no zone, and Recommended fixes says which pass unlocks them. While the set has not loaded, or its request failed, the "zones needing attention" counts read "—" rather than 0, and a failed request is retried rather than kept. `sourcevision needs-work [--json]` prints the same set from the last analysis, and `ndx export` runs it to write `api/sv/needs-work.json`, so a static dashboard marks the same zones.
