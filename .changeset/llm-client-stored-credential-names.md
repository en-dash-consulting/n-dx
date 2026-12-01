---
"@n-dx/llm-client": patch
---

Internal: `storedCredentialNames` lists the per-user credential store's entry names, optionally by prefix, without reading a value or running a helper. The dashboard uses it to list the connection credentials no connection uses.
