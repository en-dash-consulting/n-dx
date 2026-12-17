---
id: "5d2f01d8-b803-4af3-8538-075a12c09468"
type: "change"
title: "Interim: let confined test commands use localhost until confined loopback validation lands"
slug: "interim-let-confined-test-commands-use"
shortTitle: "Interim localhost for confined tests"
summary: "Lets the tests hench runs inside its sandbox start and reach their own local servers, so the pre-commit test gate stops failing for sandbox reasons. It is a stop-gap that is broader than the planned per-run isolation, which will narrow it later."
intent: "Follow-up to \"Run required loopback fixtures inside confined Hench validation\" (9a63b049, PR #1191), stacked on that PRD-only PR. In the test-coverage stack every ndx work gate failed with listen EPERM because the tool sandbox's default network \"none\" also blocks localhost: root (command-effects-manifest-contract), desktop (hub-connection), graview-face (serve), llm-client (local-provider), sourcevision (cli-serve) and web (121 files). Five tasks were closed by hand after unsandboxed reruns, which removes confinement entirely.\n\nThis change is an interim, broader localhost grant than 9a63b049 allows, and says so. A new \"loopback\" tool-network level, made the default, lets confined tool children (the test gate, completion test command, requirement validation commands, typecheck batches and the git hooks of hench's commits) bind, accept and connect on localhost and use unix sockets under the project and sandbox tmp directories. On macOS Seatbelt cannot filter by port or peer, so any listener on the host's loopback is reachable: other worktrees' dev servers, the hub port, local databases and sibling gate runs. That is exactly the \"broad localhost grant\" 9a63b049 rejects. External hosts, DNS and the Docker and ssh-agent sockets stay denied, and a repository still cannot set the value.\n\nHow 9a63b049 narrows it later: once its boundary (3da7b2db) and validation-owned fixtures (95e9c0a2) land, required network assertions run on fixtures owned by the run, and its in-memory transport tasks move handler-only tests off real ports. At that point the default for tool children should return to \"none\" (or to the fixture-owned boundary), and \"loopback\" stays only as an explicit operator choice. This change does not satisfy any acceptance criterion of 9a63b049."
acceptanceCriteria:
  - "Confined tool children reach localhost by default and nothing beyond it: no other hosts, no DNS, no Docker or ssh-agent socket; explicit \"none\" and \"allow\" keep their meaning."
  - "A repository cannot set or widen the tool network; only the environment, an untracked .n-dx.local.json and the user config in ndx home can."
  - "The interim nature and the narrowing path back to 9a63b049's fixture-owned boundary are stated in the code comment, the README and the PR."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
discoveredFrom: {"item":"9a63b049-d741-41a9-9f6a-8e3de4b50ba8"}
tags:
  - "hench"
  - "sandbox"
  - "loopback"
  - "validation"
source: "ndx-capture"
---
