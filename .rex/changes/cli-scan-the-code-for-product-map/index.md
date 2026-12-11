---
id: "897fa5ac-f303-47e9-8d49-15570d23c93e"
type: "change"
title: "CLI: scan the code for product-map areas with a rex product command"
slug: "cli-scan-the-code-for-product-map"
summary: "Lets people run the same code scan that proposes product-map areas from the terminal, not only from the dashboard. This makes the scan usable in scripts and on machines where the dashboard is not running."
intent: "Add a rex CLI command (reachable as `ndx rex product scan`) that runs the area scan built for the dashboard's \"Scan code for areas\" button. By default it prints the proposed areas and writes nothing; a flag applies them. It reuses the same rex core proposer and area writer, so the dashboard and the CLI cannot disagree."
acceptanceCriteria:
  - "`rex product scan` prints the areas the scan proposes, each with where it came from, and writes nothing to the PRD."
  - "An apply flag writes the proposed areas through the same core function the dashboard uses."
  - "`--format=json` prints the proposal as JSON."
  - "The command uses sourcevision zones when an analysis exists and still completes without one."
  - "It proposes no area that duplicates one already on the map, and always proposes at least one on an empty map."
  - "On a v1 tree it refuses with a message naming the v2 layout."
  - "The command appears in `rex product --help` and the README command reference."
touches:
  - "3f1ff1cf-7238-4bad-88ca-e1caf9360890"
  - "70443075-8352-48a4-a8ed-799505872d4b"
priority: "low"
tags:
  - "cli"
  - "plan"
  - "placement"
source: "ndx-capture"
blockedBy:
  - "8fd69c84-eb33-4288-915c-07e679bd918d"
---
