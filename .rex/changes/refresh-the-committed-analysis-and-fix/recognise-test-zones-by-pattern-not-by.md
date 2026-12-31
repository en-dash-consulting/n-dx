---
id: "88cc79c3-0bf2-4aed-8064-3c1d1f2c38e1"
type: "task"
title: "Recognise test zones by pattern, not by name"
slug: "recognise-test-zones-by-pattern-not-by"
summary: "The architecture checks keep a list of which code groups are tests, and the names change with every scan. Recognising them by pattern stops the checks from breaking on each refresh."
description: "The zone gates in tests/e2e/architecture-policy.test.js look up `sourcevision.zones.types` in .n-dx.json by exact zone id (lines 891, 1052, 1495, 1778). A fresh scan names test zones tests-2, tests-e2e, tests-fixtures, tests-helpers and so on, which are not listed, so they are judged as production zones. That gave four false cycles: core/tests-2, tests-2/tests-fixtures, core/tests-e2e and core/tests-e2e/tests-helpers.\n\nClassify a zone in one shared helper used by all four places. Prefer judging by the zone's files (all of them test files or test support) over its name, because a name can change and a production zone could match a name pattern. Keep explicit entries in .n-dx.json as the override."
acceptanceCriteria:
  - "All zone gates classify zones through one shared helper"
  - "A zone made only of test files is treated as a test zone whatever its id is"
  - "A zone holding production source files is never exempted by the pattern, and a test proves it"
  - "An explicit type in .n-dx.json still wins over the pattern"
  - "The fresh-scan zone graph reports no cycle that runs through a test zone"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
