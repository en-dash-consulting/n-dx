---
id: "5d30d451-4c30-4cee-af08-6289dada22f0"
type: "change"
title: "ndx config cannot repair a boolean setting stored as a string"
slug: "ndx-config-cannot-repair-a-boolean"
shortTitle: "ndx config can't repair a mistyped true/false setting"
summary: "A typo like \"yes\" in a true/false setting breaks hench commands, and the obvious repair command quietly saves the text \"false\" instead of fixing it, so the project stays broken."
intent: "Found by the adversarial review of fix/demo-walkthrough-bugs (finding 5, pre-existing; verdict out-of-scope there, captured here). `ndx config hench.skipFullTestGate yes .` stores the string \"yes\" (coerceValue keeps a first-time value that is not \"true\"/\"false\" as typed). Then `ndx hench record` and `ndx hench config` throw \"Invalid hench config: skipFullTestGate: expected boolean, received string\", and `ndx work` warns and falls back to defaults on every run. The repair the error points at, `ndx config hench.skipFullTestGate false .`, stores the string \"false\", because coerceValue (packages/core/config.js:868) keeps the existing value's type and the existing value is a string. It exits 0 and prints `= false`, so it looks fixed and is not. Same for hench.autonomous and every other boolean setting; this branch's schema change added skipFullTestGate and selfHeal to the affected keys. Fix (recommended): a known-boolean set beside NUMBER_SETTINGS / STRING_SETTINGS, read as a boolean whatever the file holds today, refusing anything but true/false with a message naming the setting; derive or check the set against the hench schema so a new boolean cannot be forgotten."
acceptanceCriteria:
  - "`ndx config <boolean setting> false` stores the boolean false when the file holds a string there today, and hench loads the config again"
  - "`ndx config <boolean setting> yes` is refused with a message naming the setting and the accepted values, and nothing is written"
  - "A test fails if a boolean field of the hench config schema is missing from the set ndx config treats as boolean"
touches:
  - "f69ce6c6-57f4-4fc6-8f06-beb5e538d8fc"
priority: "medium"
discoveredFrom: {"item":"0ba45e9c-804b-4547-bd2d-09b83402b537"}
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
  - "demo-walkthrough"
  - "bug"
source: "ndx-capture"
---
