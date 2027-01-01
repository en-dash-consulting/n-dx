---
"@n-dx/llm-client": patch
---

Token counts now include Claude CLI calls that failed, timed out or were retried, whenever `claude` reported what they used.

Before, a failed call reported no tokens, and a call that succeeded after a retry reported only its last attempt. The error now carries them in `tokenUsage`, and a retried call reports the sum of its attempts. A failed quick reviewer is therefore charged to its run, and the `sourcevision analyze` ledger counts failed calls. Nothing is estimated: a call whose output held no usage reports none, as before.
