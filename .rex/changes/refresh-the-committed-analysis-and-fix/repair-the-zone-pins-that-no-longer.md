---
id: "322b67bb-a96c-4a0c-b179-26777fb496e9"
type: "task"
title: "Repair the zone pins that no longer apply"
slug: "repair-the-zone-pins-that-no-longer"
summary: "Some settings that place files in a chosen code group are silently ignored because the group no longer exists. This makes each one work again or removes it."
description: "In the 2026-12-28 trial scan the zone rex-prd-engine did not form, so the 12 pins in .n-dx.json that target it were skipped. The pin for packages/hench/src/store/json.ts to hench was skipped too, because the file was not in any zone.\n\nFind out why each no longer applies, then retarget it, declare an anchor for the zone, or delete it."
acceptanceCriteria:
  - "A deep scan reports no skipped zone pins"
  - "Each pin that was removed or retargeted has its reason in the commit message"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
