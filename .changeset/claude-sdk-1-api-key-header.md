---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

Claude API calls to Anthropic now send the API key as `Authorization: Bearer`; a custom `claude.api_endpoint` or `ANTHROPIC_BASE_URL` gateway still receives `x-api-key` and no `Authorization`.

The Anthropic SDK moves to 1.x, which authenticates with a Bearer header by default. Anthropic accepts both forms, but a gateway may read only `x-api-key`, so the Claude API clients n-dx builds through the SDK (the API provider and API key validation in `@n-dx/llm-client`, and hench's API loop and failover) keep the old header whenever `claude.api_endpoint` is configured or `ANTHROPIC_BASE_URL` is set. A configured `claude.api_endpoint` takes precedence over the variable. Nothing needs changing in an existing setup.
