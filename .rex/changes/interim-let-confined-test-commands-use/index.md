---
id: "5d2f01d8-b803-4af3-8538-075a12c09468"
type: "change"
title: "Confined test commands can use localhost, isolated per run on Linux and host-wide on macOS"
slug: "interim-let-confined-test-commands-use"
shortTitle: "Localhost for confined test commands"
summary: "Lets the tests hench runs inside its sandbox start and reach their own local servers, so the pre-commit test gate stops failing for sandbox reasons. On Linux each run gets its own private loopback; on macOS the sandbox can only allow the whole local loopback, which is the accepted trade-off."
intent: "Every ndx work gate in the test-coverage stack failed with listen EPERM because the tool sandbox's default network \"none\" also blocked localhost on macOS: root (command-effects-manifest-contract), desktop (hub-connection), graview-face (serve), llm-client (local-provider), sourcevision (cli-serve) and web (121 files). Five tasks were closed by hand after unsandboxed reruns, which removed confinement entirely.\n\nThis is the standing approach for loopback in confined validation, chosen over the per-run fixture boundary in \"Run required loopback fixtures inside confined Hench validation\" (9a63b049, PR #1191). A \"loopback\" tool-network level, the default, lets confined tool children (the test gate, completion test command, requirement validation commands, typecheck batches and the git hooks of hench's commits) bind, accept and connect on localhost and use unix sockets under the project and sandbox tmp directories. External hosts, DNS and the Docker and ssh-agent sockets stay denied, and a repository cannot set the value.\n\nBy platform, tested: on Linux it is bwrap --unshare-net, a private loopback per run, so host services, sibling runs, external hosts and DNS are unreachable; that already meets 9a63b049's isolation goal there. On macOS Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so loopback reaches every listener on the host (other worktrees' dev servers, local databases, Docker-published ports); that is the accepted trade-off. Narrowing macOS where Seatbelt allows, and moving handler-only tests to in-memory transports, stay with 9a63b049."
acceptanceCriteria:
  - "Confined tool children reach localhost by default and nothing beyond it: no other hosts, no DNS, no Docker or ssh-agent socket; explicit \"none\" and \"allow\" keep their meaning."
  - "A repository cannot set or widen the tool network; only the environment, an untracked .n-dx.local.json and the user config in ndx home can."
  - "The per-platform reach (a private per-run loopback on Linux, host-wide loopback on macOS) is stated in the code comment, the README and the PR, without calling the default interim."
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
