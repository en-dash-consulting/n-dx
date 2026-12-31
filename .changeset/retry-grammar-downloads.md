---
"@n-dx/lang-runtime": patch
---

Internal: the grammar build script retries a download that fails with a network error or HTTP 408, 429 or 5xx, up to 4 attempts, and a final failure names the URL and the cause. A checksum mismatch still fails at once.
