---
id: "dd778a17-c3e7-44dc-87e9-897a0c23cc24"
type: "task"
title: "Name the package of an import from its files, not its zone"
slug: "name-the-package-of-an-import-from-its"
shortTitle: "Name an import's package from its files, not zone"
summary: "One architecture check decides which package code belongs to from the first file in its group. Some groups mix packages, so a forbidden import could go unseen. The check will look at the files themselves."
description: "tests/helpers/zone-gates.js, findCouplingViolations. It takes each end's package from packageFamilies(zones), which is the package of the zone's first file. Eight zones in the committed baseline mix packages. Reproduced: packages/hench/src/store/suggestions.ts is in zone `graview`, whose first file is in packages/graview; a planted crossing from it to packages/rex/src/cli/index.ts (zone `rex-cli`) returns no violation, because the check compares graview with rex.\n\nDo:\n- Take the two package names from the crossing's own files, `c.from` and `c.to` (`packages/<name>/...`). Fall back to the zone's family only when a file is not under packages/ or is missing.\n- Two files in the same zone but in different packages are also a crossing for this check: the `fromZone === toZone` skip must not hide one, if zones.json lists such pairs. Check whether it does; if crossings only ever hold pairs from different zones, keep the skip and say so in the comment.\n- Keep the exemptions by zone: both zones must still be production zones, and pins still apply.\n- Keep the message's shape.\n- Leave findZoneCycles alone; it works on zones by design.\n\nTests in tests/unit/zone-gates.test.js: a mixed zone whose first file is from another package, with a planted hench to rex import, is reported; the reverse case, where the zone's first file is hench but the importing file is from an allowed package, is not; the existing single-package case stays. The committed baseline must stay green: a check on 2026-12-31 found no real import between the three packages by file.\n\nNo changeset: only tests change."
acceptanceCriteria:
  - "A planted import from packages/hench/src/store/suggestions.ts to packages/rex/src/cli/index.ts is reported with the committed zones, pins and types"
  - "An import from an allowed package is not reported because its zone's first file is from hench, rex or sourcevision"
  - "Test and infrastructure zones stay exempt and pins still apply"
  - "The architecture policy test passes on the committed baseline"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
