---
"@n-dx/sourcevision": patch
---

`ndx analyze` now reports untested source, indirectly reached source, candidate redundant tests and tier coverage as findings `rex recommend` lists; `ndx self-heal` ignores them.

`Untested:` (warning) names a file with exported functions that no test reaches at any depth, with those functions; at most 12 per run, most incoming calls first, then by path, with an `Untested summary:` stating "12 of N" and listing the rest. Entrypoint, config and types files are skipped. `Reached only indirectly:`, `Candidate redundant tests:` (tests whose direct imports and called functions are at least 90% alike) and `Tier coverage:` are `info`, aggregated per zone. Each run replaces the previous run's findings.

These findings have the new category `tests`. The LLM passes and the judge never assign it, and never change such a finding's category or severity. `ndx self-heal` leaves them out because code covered only through spawned end-to-end runs reads as untested; analysis, `rex recommend`, the dashboard and MCP still show them. tests.json's `summary.untestedSourceFiles` carries the same N as `Untested summary:`.

Pass-0 findings anchored to different code are no longer merged as near-duplicates because their text follows the same template, nor through an LLM finding similar to both.
