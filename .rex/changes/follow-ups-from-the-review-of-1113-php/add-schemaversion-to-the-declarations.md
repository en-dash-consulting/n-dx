---
id: "8e0869a8-8b97-4c56-b13b-b306b46f4a27"
type: "task"
title: "Add schemaVersion to the declarations.json example and test several unbraced namespaces"
slug: "add-schemaversion-to-the-declarations"
description: "The declarations.json example in docs/packages/sourcevision.md has no schemaVersion, while the sites.json example has it. Several unbraced namespaces in one file (namespace A; … namespace B; …) are untested, though the code reads correctly."
acceptanceCriteria:
  - "The declarations.json example carries schemaVersion"
  - "A test covers two unbraced namespaces in one file"
priority: "low"
source: "ndx-adversarial-review"
---
