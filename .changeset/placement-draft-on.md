---
"@n-dx/web": patch
---

An Inbox change's placement form now offers **Draft with the model** by default while the Sidecar is off (`rex.placementDraft`).

With the Sidecar on, also the default now, **Place with Sidecar** still takes its place. Each draft is one LLM call, only when you press the button, and it writes nothing. Store `false` for `features.rex.placementDraft` in `.n-dx.json` to hide it; the draft endpoint then refuses as before.
