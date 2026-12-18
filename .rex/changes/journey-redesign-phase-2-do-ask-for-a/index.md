---
id: "c86d4661-d030-4e1d-ae7b-35d7653fff84"
type: "change"
title: "Journey redesign phase 2 (Do): ask for a change and keep or undo the result without a terminal"
slug: "journey-redesign-phase-2-do-ask-for-a"
shortTitle: "Journey redesign 2: Do"
summary: "Lets a user describe a change in one box, have n-dx build it, get called back when it is ready, and then keep it or undo it. This is the first point where a newcomer can get real work done on their own."
intent: "Phase 2 of the simplified user journey; builds on phase 1 (See). Design source: `mockups/ndx-simple-desktop/index.html` (Ask flow, Building, Result, notifications).\n\nThis phase is where the redesign's success test can first pass: a friend, shown n-dx by a teammate, reaches a kept result on their own without asking questions. That makes \"no dead ends\" a requirement of the phase, not a nicety. The stalls found in today's journey each need a path the user can get through unaided: the trust prompt, a working folder with uncommitted work, a missing test command, and a build that finishes while the window is closed.\n\nDecisions already made by the product owner (2026-12-18):\n- A request made in the dashboard may skip the re-trust prompt when trust was already applied to that worktree. Recommended limit, to be confirmed in the task: carry trust forward only for changes the user made through the n-dx UI; a build that itself edits something trust covers (for example the test command) still prompts.\n- A save point includes the user's own uncommitted work.\n- Good news on the Result page is one checkmark with details on request; only a problem that could change the decision gets space on the page.\n- Desktop is the front door, so a finished build must be able to call the user back with a native notification and a dock badge.\n\nCheckpoint at the end of the phase: the friend test, on the sample project."
acceptanceCriteria:
  - "From Home, typing a request and confirming it starts a build with no terminal command and no visit to another page"
  - "A project with uncommitted work, an untrusted change or no test command each lead to a screen the user can act on, never to a refusal with a command to run"
  - "When a build finishes with the window closed, Desktop shows a notification that opens the result"
  - "Keep leaves the change in place; Undo restores the project, including uncommitted work, to the moment before the build"
  - "The phase 2 browser journeys pass, including keep a result and undo a result"
amends: [{"target":"ask-to-result-journey","delta":"added","summary":"Adds the path from a typed request to a result the user keeps or undoes","criteria":{"add":[{"id":"ask-one-box","text":"A request typed on Home is restated in plain terms for the user to confirm before any work starts"},{"id":"ask-no-dead-ends","text":"Trust, uncommitted work and a missing test command are each resolved from the screen that reports them"},{"id":"result-keep-undo","text":"A finished build can be tried, kept or undone, and Undo restores the project to the moment before the build, uncommitted work included"},{"id":"result-quiet","text":"A result whose checks all pass shows that as one line; only a problem that could change the decision is shown in full"},{"id":"result-callback","text":"The user is notified when a build is ready or needs them, including when the window is closed"}]},"proposed":"A user can describe a change in everyday words, have it built, be called back when it is ready, and keep or undo the result, without using a terminal.","under":"4d62fa6c-ad0d-4e1e-91f8-c2f1ebe696e7","title":"Ask-to-result journey","type":"capability"}]
priority: "high"
tags:
  - "journey-redesign"
  - "phase-2"
blockedBy:
  - "477210a6-bb44-48e3-b4ff-72ae328880ce"
---
