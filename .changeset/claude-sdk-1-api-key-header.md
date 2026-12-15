---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

Claude API calls to Anthropic now send the API key as `Authorization: Bearer`; a custom `claude.api_endpoint` still receives `x-api-key` and no `Authorization` header.

The Anthropic SDK moves to 1.x, which authenticates with a Bearer header by default. Anthropic accepts both forms, but a gateway configured as `claude.api_endpoint` may read only `x-api-key`, so every Claude API client n-dx builds (the API provider, the key check in `ndx config`, and hench's API loop and failover) keeps the old header for a custom endpoint. Nothing needs changing in an existing setup.
