---
"@n-dx/web": patch
"@n-dx/llm-client": patch
---

The dashboard's Ask page and the Explain buttons on Problems and Suggestions now show by default (`sourcevision.ask`).

Each question spends tokens on one LLM call, and only when you ask one. To keep Ask off, store `false` for `features.sourcevision.ask` in `.n-dx.json` or switch it off in Settings › Project; its routes then refuse as before.

A project config that exists but cannot be parsed now reads every feature toggle as off, including ones that are on by default, since it may hold a stored `false`. Settings › Project and the dashboard read it the same way, so they never show a feature whose routes refuse it.
