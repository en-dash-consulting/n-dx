---
id: "e29b4486-bc43-43ea-9048-27269e6b8991"
type: "change"
title: "On macOS, a process keeps one identity for its whole life, so the hub still stops an adopted server that has loaded more files"
slug: "on-macos-a-process-keeps-one-identity"
shortTitle: "macOS: keep one identity per process"
summary: "On a Mac, the hub can say a project server has stopped while it is still running, and later start a second one beside it. This makes the hub recognise its own server for as long as that server runs."
intent: "Failure, macOS only: readProcessIdentity (packages/web/src/hub/process-identity.ts) builds the identity from `ps -o lstart=` plus lsof's `-d cwd,txt` output. The txt entries are every file mapped into the process, not only its executable. Node maps more files on its first outgoing fetch (icudt*.dat, system framework caches) and when it loads a native module, so the identity of a running process changes.\n\nReproduced on macOS 25.6 with Node 26.14:\n- A ProjectSupervisor attached to a stand-in server that then made its first fetch answered stop() with { stopped: true } and logged \"is not the server it adopted; forgetting it without a signal\", while the server was still running. The same server without the fetch was stopped.\n- waitForRecordedExit in tests/e2e/process-exit-wait.js, which uses this reader, returned true for a running process after its first fetch.\n- A process that only served requests kept its identity, and so did a real project server through normal pages. A project server makes outgoing requests from the local model check, the LLM connection test and a tracker sign-in.\n\nConsequence: stopNow() in packages/web/src/hub/children.ts treats \"different\" as not our server, forgets the pid and port and reports it stopped, so a later start can run a second server beside it.\n\nFix:\n1. Build the macOS identity only from facts that stay the same while the process loads files: the start time, process group, command name and working directory. Stop including mapped files; asking lsof for `-d cwd` only is the simplest way. If the executable is kept, show it cannot be confused with another mapped file.\n2. Keep null for a start time or lsof output that cannot be read. Do not change Linux, Windows or the fallback reader, and do not change the comparison or stop rules in children.ts.\n3. Correct the module comment, which says the lsof fields are the \"working directory and executable\".\n4. Tests: a real child process whose identity is read before and after its first fetch (loopback only), and an adopted server that makes its first fetch after attach and is then really stopped. Update the unit cases that expect mapped files in the identity to the new rule; do not drop their coverage of the working directory, start time and unreadable output. Where a sandbox refuses `ps`, follow the existing psExecRefused pattern.\n5. Add a patch changeset for @n-dx/web as a new file, following .claude/skills/ndx-release-notes/SKILL.md. Update docs only where they state what the identity is made of.\n\nOut of scope: extension-fixture.test.js and cli-start-hub.test.js (another branch edits them), and tests/e2e/process-exit-wait.js, which is fixed by the reader. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "On macOS, a test reads the same non-null identity for one running process before and after its first outgoing fetch, and that test fails with the current reader"
  - "A test attaches the hub's supervisor to a server that then makes its first outgoing fetch, stops it, and shows that the server process has exited and stop() reports it stopped; on macOS that test fails with the current reader"
  - "Tests still show that two processes started at different times read as different, that a different working directory reads as different, and that an unreadable start time or lsof answer reads as null"
  - "The Linux, Windows and fallback readers and the stop rules in packages/web/src/hub/children.ts are unchanged"
  - "A new patch changeset for @n-dx/web describes the effect a user sees"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
discoveredFrom: {"item":"04e62888-f759-4e29-920a-f77bb0b30aca"}
tags:
  - "hub"
  - "macos"
  - "process-lifecycle"
source: "ndx-capture"
---
