---
"@n-dx/hench": patch
---

`ndx work` on a CLI vendor keeps accented and non-Latin characters intact in the run's summary and log when the vendor's output splits one across two reads.

Each stdout and stderr stream now decodes through its own UTF-8 decoder, so a character cut at a pipe-chunk boundary no longer becomes replacement characters.
