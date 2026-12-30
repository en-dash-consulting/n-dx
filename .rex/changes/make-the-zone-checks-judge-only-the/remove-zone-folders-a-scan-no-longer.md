---
id: "e53e4ab7-9ce7-4db3-991f-40487bbc5358"
type: "task"
title: "Remove zone folders a scan no longer has, at every level"
slug: "remove-zone-folders-a-scan-no-longer"
shortTitle: "Remove stale zone folders at every level"
summary: "When the code map is refreshed, descriptions of groups that no longer exist can be left behind and read as current. This clears them out and removes the ones already saved."
description: "pruneStaleZoneFolders (packages/sourcevision/src/analyzers/zone-output.ts) collects the last id segment of every zone AND sub-zone into one set, then compares only the top-level folders with it. So a top-level folder survives when any sub-zone shares its name: orchestration-core has a sub-zone core/core, which kept October's .sourcevision/zones/core. It also never looks below the top level. On this baseline 61 of 236 zone folders match nothing in zones.json: 14 in core, 14 in hench, 23 in sourcevision, 8 in llm-client, 2 in language-pack-foundation.\n\nDO:\n1. Prune level by level: a folder in zones/ stays only when a top-level zone writes to it, and a folder in <zone>/zones/ only when a direct sub-zone of that zone writes to it. A zone with no sub-zones keeps no zones/ folder. Use one function for the folder name in both the prune and emitSingleZoneOutput, so they cannot disagree. Two siblings can share a folder name; do not fail on that.\n2. Tests in packages/sourcevision/tests/unit/analyzers/zone-output.test.ts: a renamed top-level zone whose old name survives as a sub-zone; a removed nested sub-zone; a zone that lost all its sub-zones; current folders and non-directory entries kept. Use generateZoneOutputs or the exported prune directly, whichever is real.\n3. Remove the 61 stale folders from the committed baseline: write a throwaway script outside the repository that calls the fixed prune on .sourcevision/zones with .sourcevision/zones.json (build sourcevision first), then `git add` the deletions. Do NOT run any analysis, and change nothing else under .sourcevision. Afterwards every summary.json folder must match a zone or sub-zone and every zone must still have its summary.\n4. Add a check to tests/e2e/architecture-policy.test.js beside the zone gates: every folder under .sourcevision/zones, nested ones too, belongs to a zone in zones.json. It skips with ANALYSIS_ABSENT like its neighbours.\n\nPatch changeset for @n-dx/sourcevision; read .claude/skills/ndx-release-notes/SKILL.md first."
acceptanceCriteria:
  - "A sub-zone's name never keeps an unrelated top-level folder"
  - "Stale folders below the top level are removed too"
  - "The committed baseline holds one folder per zone and sub-zone and no others, with no other .sourcevision change"
  - "The new policy check fails when a stale folder is added back"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
