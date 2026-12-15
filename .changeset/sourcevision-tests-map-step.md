---
"@n-dx/sourcevision": patch
"@n-dx/web": patch
---

`ndx analyze` now writes `.sourcevision/tests.json`, also under `--fast`: which source files and exported functions each test reaches, and each source file's nearest tests.

Phase 7, after the call graph, builds it from the import graph, the call graph and test-behaviour facts, with no model call. Each test gets its tier from its path (`unit`, `integration`, `e2e`), the source files it imports directly with counts of deeper reach by depth (helpers it imports count no depth), and its spawn, port, network, sleep and clock calls, including those in its helpers. A JavaScript or TypeScript call is `mocked: true` when a mock replaces it (a module mock, a stubbed or assigned global such as `fetch`, a spy given a replacement, fake timers, a set system time) and `mocked: false` when none does; a language pack's calls leave `mocked` out, as the pack cannot tell. Only `mocked: false` is real behaviour. Each source lists its direct tests, or up to five of its nearest when none is direct, with counts of every test that reaches it by depth and tier. tests.json prints each test and source entry on one line, so line tools can read it; the line layout is not a contract. A failure in the phase warns, removes any previous tests.json and does not fail the run. The dashboard's live analyze page lists the new phase.
