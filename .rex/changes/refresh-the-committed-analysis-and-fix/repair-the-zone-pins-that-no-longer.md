---
id: "322b67bb-a96c-4a0c-b179-26777fb496e9"
type: "task"
title: "Repair the zone pins that no longer apply"
slug: "repair-the-zone-pins-that-no-longer"
summary: "Some settings that place files in a chosen code group are silently ignored because the group no longer exists. This makes each one work again or removes it."
description: "In the 2026-12-28 trial scan the zone rex-prd-engine did not form, so the 12 pins in .n-dx.json that target it were skipped. The pin for packages/hench/src/store/json.ts to hench was skipped too, because the file was not in any zone.\n\nFind out why each no longer applies, then retarget it, declare an anchor for the zone, or delete it.\n\nAlso check `sourcevision.zones.types` in .n-dx.json, found while doing 88cc79c3-0bf2-4aed-8064-3c1d1f2c38e1. Zone ids are reassigned on every scan, so an old entry can land on production code: `\"rex-2\": \"test\"` now names a zone of packages/rex/src/fix files and exempts it from the zone gates. Explicit entries win over the file rule in tests/helpers/zone-type.js, so remove each \"test\" entry that the file rule already covers or that names a zone holding production files. Keep \"infrastructure\" entries, which the file rule cannot infer.\n\nVerify with a trial `node packages/sourcevision/dist/cli/index.js analyze --deep --fast .`, then restore .sourcevision, including new untracked zone folders. The fresh baseline is committed by b309987f-a0aa-4f7f-9f7a-7e1c6a152572, not here. Also drop any `configPath` constants 88cc79c3 left unused in tests/e2e/architecture-policy.test.js."
acceptanceCriteria:
  - "A deep scan reports no skipped zone pins"
  - "No \"test\" entry in sourcevision.zones.types names a zone that holds production files, in the committed baseline or in a fresh scan"
  - "The policy suite passes on the committed baseline, and on a fresh static scan fails only on the stale rex exemption"
  - "Each pin or type entry that was removed or retargeted has its reason in the commit message"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
