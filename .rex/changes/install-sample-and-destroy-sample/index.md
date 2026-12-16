---
id: "0a64d6b9-3f65-46b3-8e57-1530740c5fd6"
type: "change"
title: "install-sample and destroy-sample refuse the global --debug, --quiet and --verbose flags"
slug: "install-sample-and-destroy-sample"
shortTitle: "Sample commands refuse global flags"
summary: "The fix that stopped the sample commands treating --help as a folder also turned away the debugging and quiet flags every other command accepts."
intent: "Failure: `ndx install-sample <dir> --debug` (also --quiet, -q, --verbose) exits 1 with \"Unknown option for ndx install-sample\"; before this branch it worked, since only rest[0] was read. Evidence: packages/core/sample-app.js sampleTargetDir refuses every argument starting with \"-\"; cli.js main() reads --quiet/-q/--verbose/--debug from every command's arguments (update-notice suppression, stack traces). Reachable: any user adding --debug to see why install-sample failed. Verdict: should-fix, introduced by this branch; a few lines. Fix: ignore the global flags, take the first non-flag argument as the directory, refuse any other flag."
acceptanceCriteria:
  - "`ndx install-sample <dir> --debug`, `--quiet`, `-q` and `--verbose` install into <dir>"
  - "`ndx destroy-sample <dir> --debug` destroys the sample in <dir>"
  - "Any other flag is still refused with a usage hint, and --help still prints help"
  - "tests/e2e/cli-install-sample.test.js covers a global flag after the directory"
touches:
  - "f69ce6c6-57f4-4fc6-8f06-beb5e538d8fc"
priority: "medium"
discoveredFrom: {"item":"7abeb998-1964-47ee-b52e-4f4f2bef981e"}
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
  - "demo-walkthrough"
  - "bug"
source: "ndx-adversarial-review"
---
