---
"@n-dx/sourcevision": patch
---

`ndx analyze` now reports untested source files, source reached only indirectly, candidate redundant tests and per-zone tier coverage as zones.json findings, so `rex recommend` sees them.

`Untested:` (warning) names a file with exported functions that no test reaches at any depth, with those functions; at most 12 per run, by incoming calls, with an `Untested summary:` counting the rest. Entrypoint, config and types files are skipped. `Reached only indirectly:`, `Candidate redundant tests:` (tests whose direct imports and called functions are at least 90% alike) and `Tier coverage:` are `info`, aggregated per zone. Each run replaces the previous run's findings.

Pass-0 findings anchored to different code are no longer merged as near-duplicates because their text follows the same template.
