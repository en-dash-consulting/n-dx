---
"@n-dx/sourcevision": patch
---

`ndx analyze` now classifies a file a language pack marks as an entry point (a PHP script run by cron) as `entrypoint`, even when its folders look like a utility library, such as `app/lib/core/`.

A pack signal is read from the file's content, so the archetype it supports is now the primary one whatever the path scores of the others; the path-based archetype stays a secondary one. Files without pack signals are classified as before.
