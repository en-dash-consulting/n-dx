---
id: "9a63b049-d741-41a9-9f6a-8e3de4b50ba8"
type: "change"
title: "Run required loopback fixtures inside confined Hench validation"
slug: "run-required-loopback-fixtures-inside"
shortTitle: "Confined loopback validation"
summary: "Let required tests communicate with their own temporary services while keeping other projects, local services and external networks private."
intent: "Follow-up to #1184 and the #1187 review. On macOS the confined web-stop-permission suite returned exit 1 after 419 ms because three required listeners received EPERM. #1186 makes that refusal visible. Loopback for confined validation is now provided by the default \"loopback\" tool network (change 5d2f01d8), the standing approach: a private per-run loopback on Linux (bwrap --unshare-net, which already reaches no host listener, sibling run or external network) and host-wide loopback on macOS, where Seatbelt can name an exact port but not a range or a run's own ephemeral listeners. This change narrows what remains: reduce macOS loopback reach where Seatbelt can enforce it, and move tests that only call a handler or a client to in-memory transports so they need no socket at all. Scope it to the mandatory validation command and its children, independent of vendor and repository trust. Keep ordinary agent commands, Git access and approval behavior unchanged. Use one ndx work task per implementation draft after review. The mock-network tasks shrink the set of tests that need a real socket: tests that only call a handler or a client move to in-memory transports so they run under any tool network, sandbox.network \"none\" included, while assertions about networking itself keep real sockets. Start them after #1172, #1195 and #1207 merge. The mock-network tasks cover network use only: tests that start child processes (git, the CLIs) are out of their scope, and so are failures from the sandbox refusing ps (change 7d9869c1) or hiding .rex and .hench."
acceptanceCriteria:
  - "Required network assertions execute under the default loopback tool network; on macOS, any narrowing beyond host-wide loopback that Seatbelt can enforce is applied, and what it cannot enforce is recorded per backend."
  - "Prove pass, real assertion failure, denied startup and cleanup through the confined gate. No added exclusions, silent skips, unconfined retries or raised deadlines."
  - "Record actual coverage by platform and backend and distinguish a verified result from a capability that could not be tested."
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
  - "loopback"
source: "ndx-capture"
---
