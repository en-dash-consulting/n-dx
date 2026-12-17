---
"@n-dx/hench": patch
---

`ndx config hench.skipFullTestGate true` now turns off the full test gate; before, the setting was saved to `.hench/config.json` and silently ignored.

Action needed: if `.hench/config.json` already has `"skipFullTestGate": true`, runs now skip the gate. Remove the key (or set it to `false`) to keep the gate.

The config schema did not declare `skipFullTestGate`, `planOnlyMaxRetries` or `selfHeal`, and loading `.hench/config.json` dropped every undeclared key. The same keys in `.n-dx.json` were already honored. A non-boolean `skipFullTestGate` in `.hench/config.json` is now refused like any other invalid field.
