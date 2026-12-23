---
id: "ecc868bc-3613-4769-ab19-d5cc360260ec"
type: "change"
title: "Sourcevision tests map: which tests cover which code, with findings for gaps, redundancy and tier mismatch"
slug: "sourcevision-tests-map-which-tests"
shortTitle: "Sourcevision tests map and test findings"
summary: "Sourcevision works out, for any project, which tests exercise which source files and reports code with no tests, tests that duplicate each other, and unit tests that secretly depend on servers or timers. This is the evidence the rest of the testing work reads."
intent: "Adds a static test-evidence layer to sourcevision that needs no test run, so it works for every project.\n\nWhat exists today: FileRole `test` on inventory entries, import edges from test files in imports.json, a function-level call graph, a `test-only-module` typed finding, and an sdlc-profile `tests` block that counts suites by path. There is no per-source \"tested by\" map and no finding for untested code or redundant tests.\n\nDesign:\n- A new analyzer step after the call graph writes `.sourcevision/tests.json`: for each test file, its declared tier (from its path), the source files and exported functions it reaches through the import graph and call graph, and its observed behaviour (spawns a process, binds a port, makes a network call, real sleep, wall-clock read). For each source file, the test files that reach it.\n- Findings land in zones.json `findings`, the file rex recommend already reads, so they reach the PRD with no rex change: untested exported function or source file; the same subject reached by unit, integration and e2e tests; test files with near-identical reach; tier mismatch (a test in a unit directory that spawns, binds or sleeps); real sleep before an assertion; wall-clock assertion.\n- MCP: `get_file_info` gains a `testedBy` list, and a new tool returns the tests map for a file or zone.\n- Language-specific spawn, sleep and network patterns come from language packs as a new fact kind in the lang-kit pack contract. Sourcevision must not hard-code per-language test logic outside packs.\n- rex's generic scanner criteria (\"Add unit tests for critical code paths\") are replaced by criteria that name the untested subject from the finding.\n\nArchitecture rules that apply: rex and sourcevision never import each other, the file is the contract; hench reads tests.json as a plain file, as it reads PRIMER.md, with a contract test."
acceptanceCriteria:
  - "`sourcevision analyze --fast` on a project with tests writes `.sourcevision/tests.json` listing, for each test file, its tier and the source files it reaches, and for each source file the tests that reach it"
  - "tests.json is registered in the data-file list and schema, and is produced without any LLM call"
  - "A source file with exported functions that no test reaches produces an untested finding in zones.json naming the file"
  - "A test under a unit directory that spawns a process, binds a port or awaits a real sleep produces a tier-mismatch finding naming the test and the behaviour"
  - "Two test files whose reached source sets are near-identical produce one redundancy finding naming both"
  - "`get_file_info` returns a `testedBy` list for a source file, and a tests-map MCP tool returns the map for a file or zone"
  - "Spawn, sleep and network patterns for a non-JavaScript language come from its language pack through the pack contract, shown for at least one pack"
  - "`rex recommend` turns an untested finding into a task whose acceptance criteria name the untested subject, and no longer emits the generic 'Add unit tests for critical code paths' criterion"
  - "Running the analyzer on this repository flags the unit-tier offenders that Test health A's register lists, within a stated tolerance"
amends: [{"target":"b032d233-40f4-48f8-af76-e86196fb771a","delta":"added","summary":"Sourcevision tests map: which tests cover which code, with findings for gaps, redundancy and tier mismatch","criteria":{"add":[{"id":"c1","text":"Analyze writes a tests map listing each test file's tier and reached source files, and each source file's tests."},{"id":"c2","text":"Untested source, near-identical tests and unit-tier tests that spawn, bind a port or sleep are reported as findings that rex recommend can turn into tasks."},{"id":"c3","text":"The tests map is available through MCP for a file or a zone."},{"id":"c4","text":"Language-specific test behaviour patterns come from language packs, not from sourcevision itself."}]},"proposed":"On every analyze, sourcevision maps each test file to the source it reaches and each source file to the tests that reach it, without running tests or calling an LLM, and reports untested code, redundant tests and tests whose behaviour does not match their tier.","under":"ebe4c082-7e93-44ee-a286-cf01c05dd907","title":"Tests map: which tests cover which code","type":"capability"}]
priority: "high"
tags:
  - "testing"
  - "sourcevision"
  - "test-evidence"
source: "ndx-capture"
blockedBy:
  - "22e4c58c-6192-4640-bc57-f52f3c6f72b4"
---
