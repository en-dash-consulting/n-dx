---
"@n-dx/sourcevision": patch
"@n-dx/web": patch
---

`ndx analyze` now writes `.sourcevision/tests.json`, also under `--fast`: which source files and exported functions each test reaches, and which tests reach each source file.

Phase 7, after the call graph, builds it from the import graph, the call graph and test-behaviour facts, with no model call. Each test gets its tier from its path (`unit`, `integration`, `e2e`), the source it reaches with import depth (helpers it imports count no depth), and its spawn, port, network, sleep and clock calls, including those in its helpers, marked `mocked` when the test mocks the call's module. A failure in the phase warns, removes any previous tests.json and does not fail the run. The dashboard's live analyze page lists the new phase.
