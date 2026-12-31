---
"@n-dx/hench": patch
---

The quick review step (experimental, off by default; enable with `hench.quickReview.enabled`) costs less on the Claude CLI, with the same reviewers and the same input.

On a Claude subscription, Claude Code writes the prompt cache for one hour, at twice the input price. The reviewers and the check of the fix are one call each and never read it back, so they now run with caching off (`DISABLE_PROMPT_CACHING=1`). The fix session and its repair use the five-minute cache, at 1.25 times the input price (`FORCE_PROMPT_CACHING_5M=1`). These are list prices. A session with an API key already used the five-minute cache. The work session, the review pass and Codex are unchanged.
