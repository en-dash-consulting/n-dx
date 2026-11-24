---
"@n-dx/lang-runtime": patch
---

`ndx analyze` with a language pack now parses a non-UTF-8 file under 1 MiB on disk instead of skipping it and reporting it as over the parser size limit.

The limit was measured on the decoded text, where each invalid byte becomes a 3-byte replacement character, so a large latin-1 file could measure over 1 MiB although it is smaller on disk. The limit now applies to the file's size on disk; such a file is listed only under `notUtf8` in imports.json `summary.parseIssues`, and its facts are read.
