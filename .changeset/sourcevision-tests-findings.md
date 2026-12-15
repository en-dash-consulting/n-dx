---
"@n-dx/sourcevision": patch
---

`ndx analyze` now reports untested source, indirectly reached source, candidate redundant tests and tier coverage as findings `rex recommend` lists; `ndx self-heal` ignores them.

`Untested:` (warning) names a file with exported functions that no test reaches at any depth, with those functions; at most 12 per run, most incoming calls first, then by path, with an `Untested summary:` stating "12 of N" and listing the rest. Entrypoint, config and types files are skipped. `Reached only indirectly:`, `Candidate redundant tests:` (tests whose direct imports and called functions are at least 90% alike) and `Tier coverage:` are `info`, aggregated per zone. Each run replaces the previous run's findings. The analysis is static: `Untested:` can miss code covered only through a spawned CLI, so check for such a test before writing a new one.

`Tier mismatch:` (warning) names a unit test that spawns a process, binds a port, calls the network or awaits a real sleep that it does not mock, with each call's callee and `file:line` (a helper's file when the call sits in one), at most five listed with the count stated. At most 12 are shown, most real calls first, then by path, with a `Tier mismatch summary:` stating "12 of N shown". Unit tests with such calls the analysis cannot confirm as real (a language pack's calls, which may be mocked, or a `.listen` that may not open a port at all) get no warning, only one `Unconfirmed behaviors:` info line per zone with their count. Unit tests that share one helper's call each keep their own `Tier mismatch:` finding. `Real sleep before assertion:` and `Wall-clock assertion:` are info per zone, in any tier, each with a count and a capped list of `file:line` sites; they read the JavaScript and TypeScript parse only and miss sleeps in hooks or helper functions and values passed through functions or objects.

These findings have the new category `tests`. The LLM passes and the judge never assign it, and never change such a finding's category or severity. `ndx self-heal` leaves them out because code covered only through spawned end-to-end runs reads as untested; analysis, `rex recommend`, the dashboard and MCP still show them. tests.json's `summary.untestedSourceFiles` carries the same N as `Untested summary:`.

Pass-0 findings anchored to different code are no longer merged as near-duplicates because their text follows the same template, nor through an LLM finding similar to both, and an anchored one is never replaced by an unanchored near-duplicate.
