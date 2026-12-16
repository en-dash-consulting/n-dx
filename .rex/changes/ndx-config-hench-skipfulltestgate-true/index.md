---
id: "0ba45e9c-804b-4547-bd2d-09b83402b537"
type: "change"
title: "ndx config hench.skipFullTestGate true is silently ignored"
slug: "ndx-config-hench-skipfulltestgate-true"
shortTitle: "hench.skipFullTestGate setting silently ignored"
summary: "Turning off the full test gate through settings appears to work, but the agent never sees the setting."
intent: "`ndx config hench.skipFullTestGate true .` writes the key to `.hench/config.json` (`.ndx/hench/config.json` on the new layout), but hench's `loadConfig` returns the schema-parsed copy of that file on its valid path, and `HenchConfigSchema` does not declare `skipFullTestGate`, so the parse drops it. `ndx work --resolve` then reports `skipTestGate: false` from `built-in`. The override layers (`.n-dx.json`, `.n-dx.local.json`) already keep undeclared keys; the base file must too. Same exposure for `planOnlyMaxRetries` and `selfHeal`."
acceptanceCriteria:
  - "hench loadConfig keeps skipFullTestGate, planOnlyMaxRetries and selfHeal from .hench/config.json when the file is valid"
  - "After `ndx config hench.skipFullTestGate true .`, `ndx work --task=<id> --resolve .` reports skipTestGate true from hench.skipFullTestGate"
  - "A regression test covers loading an undeclared key from a valid base config"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
tags:
  - "demo-walkthrough"
  - "bug"
source: "ndx-capture"
---
