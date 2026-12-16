---
id: "efa5b34d-db50-4c3d-ac7b-59239028cae3"
type: "change"
title: "Make --help show help, and do nothing else, for claim, tree, tree-diff, install-sample and destroy-sample"
slug: "make-help-show-help-and-do-nothing"
shortTitle: "Help-safe five commands"
summary: "Asking five ndx commands for help today runs them instead: two install or delete the sample app, and three fail outside a set-up project. This makes --help only print help for each of them."
intent: "On main, `ndx install-sample --help` installs the sample app into the cwd and `ndx destroy-sample --help` destroys it (both exit 0, no help). `ndx claim --help`, `ndx tree --help` and `ndx tree-diff --help` exit 1 with NDX_CLI_NOT_INITIALIZED outside an initialised project. Cause: none of the five has an entry in ORCHESTRATOR_HELP_DEFS, so formatOrchestratorCommandHelp (packages/core/help.js) returns null and packages/core/cli.js falls through to the command's handler. Out of scope: the full 52-command routing test (test stack task c1c274ee)."
touches:
  - "4ca9aac4-cd85-4af3-96d9-c4274e2d9f83"
priority: "high"
discoveredFrom: {"item":"cc592ca6"}
---
