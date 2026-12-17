---
id: "fd8acced-43fe-4302-850f-4c15f99d7e1a"
type: "task"
title: "Give unversioned analysis files a fallback that can work, or drop the toolVersion rule"
slug: "give-unversioned-analysis-files-a"
description: "docs/architecture/public-surface.md says a file with no schemaVersion belongs to the release named in manifest.json toolVersion. toolVersion is the hard-coded constant '0.1.0' (packages/sourcevision/src/constants.ts:2) and is written only when a manifest is first created (analyzers/manifest.ts:33), so any reader following the rule maps every unversioned file to 0.1.0."
acceptanceCriteria:
  - "Either manifest.json toolVersion records the sourcevision version that last wrote the analysis, or public-surface.md no longer tells readers to use it"
  - "The documented fallback for a file with no schemaVersion can be followed and gives a true answer"
priority: "medium"
source: "ndx-adversarial-review"
---
