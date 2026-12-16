---
id: "69558c16-bc00-4e21-8bc5-5ecc7e802e98"
type: "change"
title: "The sample app ships no test command, so unattended runs on it fail the test gate"
slug: "the-sample-app-ships-no-test-command"
shortTitle: "Sample app has no test command for the gate"
summary: "The demo project's first agent run fails after the agent has already done the work, because the sample ships with nothing to test."
intent: "With the sample installed by `ndx install-sample`, `ndx work --task=<Fix Counter Bug> --yes .` without a TTY (and a dashboard Start, which runs --auto) fixed the bug, then failed at the full test gate with \"No test command configured and stdin is not a TTY\", reset the task to pending and left the fix uncommitted. The sample should come with a test command the gate can run, as a real check of the sample's code."
acceptanceCriteria:
  - "install-sample sets up a test command the full test gate can run, which checks the sample's code"
  - "An unattended run (dashboard Start or --auto) of Fix Counter Bug on a fresh sample gets past the test gate without a TTY"
  - "destroy-sample removes whatever install-sample set for the test command"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "medium"
tags:
  - "demo-walkthrough"
  - "bug"
source: "ndx-capture"
---
