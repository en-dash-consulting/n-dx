---
id: "7abeb998-1964-47ee-b52e-4f4f2bef981e"
type: "change"
title: "ndx install-sample --help installs the sample into a folder named --help"
slug: "ndx-install-sample-help-installs-the"
shortTitle: "install-sample --help installs instead of printing help"
summary: "Asking the sample-app command for help creates a stray folder and adds sample tasks to the current project instead of printing help."
intent: "Found recording the demo walkthrough: `ndx install-sample --help` treated `--help` as the target directory, created `./--help/sample-app/` and wrote sample PRD items under `./--help/.rex/`. The same path also wrote into the current repo when run with no directory. Help flags must print usage and write nothing; an unknown flag must be refused, not taken as a directory."
acceptanceCriteria:
  - "`ndx install-sample --help` and `ndx destroy-sample --help` print usage and write nothing"
  - "Any other unknown `--flag` is refused with an error rather than taken as the target directory"
  - "A test covers the help flag and the unknown-flag refusal"
touches:
  - "f69ce6c6-57f4-4fc6-8f06-beb5e538d8fc"
priority: "high"
tags:
  - "demo-walkthrough"
  - "bug"
source: "ndx-capture"
---
