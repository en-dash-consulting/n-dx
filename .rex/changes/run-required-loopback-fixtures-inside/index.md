---
id: "9a63b049-d741-41a9-9f6a-8e3de4b50ba8"
type: "change"
title: "Run required loopback fixtures inside confined Hench validation"
slug: "run-required-loopback-fixtures-inside"
shortTitle: "Confined loopback validation"
summary: "Let required tests communicate with their own temporary services while keeping other projects, local services and external networks private."
intent: "Follow-up to #1184 and the #1187 review. On macOS the confined web-stop-permission suite returned exit 1 after 419 ms because three required listeners received EPERM. #1186 makes that refusal visible. This change owns the separate capability to run those checks safely. Scope it to the mandatory validation command and its children, independent of vendor and repository trust. Keep ordinary agent commands, Git access, global sandbox settings and approval behavior unchanged. Use one ndx work task per implementation draft after review. The mock-network tasks shrink the set of tests that need this boundary: tests that only call a handler or a client move to in-memory transports so they run with sandbox.network \"none\", while assertions about networking itself keep real sockets on this change's isolated fixture. Start them after #1172, #1195 and #1207 merge. The mock-network tasks cover network use only: tests that start child processes (git, the CLIs) are out of their scope, and so are failures from the sandbox refusing ps or hiding .rex and .hench."
acceptanceCriteria:
  - "Required network assertions execute against an isolated fixture with no access to other host listeners, sibling runs or external networks. A host that cannot provide this boundary reports the prerequisite and holds completion."
  - "Prove pass, real assertion failure, denied startup and cleanup through the confined gate. No added exclusions, silent skips, broad network access, unconfined retries or raised deadlines."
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
