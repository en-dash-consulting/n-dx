---
"@n-dx/llm-client": patch
---

`ndx config credentials` no longer tells an api-mode vendor to store a key when the credential store was not read; its Auth line says the key is unknown instead.

With a store refused for its mode (or unreadable, or invalid), the credential lines already said `unknown, the store was not read`, but the Auth line for a vendor under `llm.<vendor>.auth api` still said `no key: store one with ndx config credentials.<vendor>`, pointing at a key the store may already hold. It now reads `key unknown: the credential store was not read`, beside the `Store not read:` line that names the fix.
