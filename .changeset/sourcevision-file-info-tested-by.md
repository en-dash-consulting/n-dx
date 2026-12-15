---
"@n-dx/sourcevision": patch
---

The sourcevision MCP tool `get_file_info` now says which tests cover a file, and the new tool `get_tests_map` (experimental) returns the tests map for one file or one zone.

`get_file_info`: a source file gets `testedBy`, its nearest tests with each one's tier and import depth, and `reach`, the counts of every test that reaches it. A depth above 1 means no test imports the file directly. A test file gets its tier, the files it reaches and its behaviors. Without tests.json the tool still answers, with a note to run `ndx analyze`. These tests.json fields are experimental; the rest of the tool is unchanged.

`get_tests_map` takes exactly one of `path` or `zone` and never returns the whole map. A path gives that file's source or test entry. A zone gives its source files (`testedBy`, `reach`, untested exports) and test files, at most 50 of each, with the uncapped counts stated.

The map is static, so coverage through a spawned CLI can be missed. Only a behavior with `mocked: false` is known to be real; an absent `mocked` means the analysis cannot tell. `untestedExports` can include functions that tests do call.
