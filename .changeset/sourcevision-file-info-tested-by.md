---
"@n-dx/sourcevision": patch
---

The sourcevision MCP tool `get_file_info` now says which tests cover a file, from `.sourcevision/tests.json`.

A source file gets `testedBy`, its nearest tests with each one's tier and import depth, and `reach`, the counts of every test that reaches it. A depth above 1 means no test imports the file directly. A test file gets its tier, the files it reaches and its behaviors. The map is static, so coverage through a spawned CLI can be missed. Without tests.json the tool still answers, with a note to run `ndx analyze`.
