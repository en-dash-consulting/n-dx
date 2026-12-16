---
"@n-dx/llm-client": patch
---

A fresh `ndx init` no longer reports its own generated `.codex/config.toml` as NOT TRUSTED.

The trust review flagged that file whenever it existed. It is now judged by content, like `.mcp.json`: a file that declares only n-dx's own `rex` and `sourcevision` MCP servers, as `ndx init` writes it, is no finding, and any other setting, server or argument in it is reviewed as before. The file still counts toward the trust digest, so an edit to it after `ndx trust accept` asks for review again.
