---
id: "afe7222e-42f1-4156-bb22-4a50424b3eeb"
type: "task"
title: "Reuse php-namespaces.ts for declarations instead of a second copy"
slug: "reuse-php-namespaces-ts-for"
description: "php-declarations.ts re-implements the namespace-region logic php-namespaces.ts already has (regionsOf, regionAt, inNamespace, tidy), which the resolver's declarationsOf uses. It skips tidy, so qualified names in declarations.json can differ from imports.json."
acceptanceCriteria:
  - "declarations.json is built with php-namespaces.ts's helpers"
  - "A test shows a declaration's qualified name equals the name imports.json uses for the same type, including a namespace that needs tidy"
priority: "medium"
source: "ndx-adversarial-review"
---
