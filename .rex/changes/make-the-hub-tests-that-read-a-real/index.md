---
id: "ed20e77d-77fa-44a6-b6c5-511d8e8d9fe9"
type: "change"
title: "Make the hub tests that read a real process identity pass, or say why not, inside the macOS sandbox"
slug: "make-the-hub-tests-that-read-a-real"
shortTitle: "Hub identity tests under the sandbox"
summary: "Two hub tests fail whenever the suite runs inside the macOS command sandbox, so a sandboxed run cannot tell a real hub regression from this known noise."
intent: "Found on 2026-12-21 while fixing the #1232 review comments. Inside the macOS Seatbelt sandbox the kernel refuses to exec /bin/ps because it is setuid ('operation not permitted: ps'); lsof still works. readProcessIdentity (packages/web/src/hub/process-identity.ts) needs ps's start time on macOS, so it answers null there, as its own header says. Two integration tests rely on a real read and fail in the sandbox; both pass outside it, and both are on main. Every other hub test stubs the identity and passes in the sandbox."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The web hub tests give the same result inside and outside the macOS sandbox, with no assertion weakened"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "medium"
source: "ndx-capture"
---
