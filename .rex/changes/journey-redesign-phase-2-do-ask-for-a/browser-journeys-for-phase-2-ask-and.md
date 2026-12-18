---
id: "ee4db14a-cbd6-4d6f-95c5-89a754672bbb"
type: "task"
title: "Browser journeys for phase 2: ask and build, keep a result, undo a result"
slug: "browser-journeys-for-phase-2-ask-and"
shortTitle: "Phase 2 browser journeys: ask/build, keep, undo"
summary: "Automated walk-throughs of the whole request-to-result path, so the newcomer's route to a kept result cannot quietly break."
description: "Add browser tests in the existing e2e UI suite, journey flag on, using a fixture project and a stubbed agent so no model is called:\n- Ask and build: type a request, confirm, see Building, see the result.\n- Keep a result: the request moves to Done and the files stay.\n- Undo a result: the working folder matches its state before the build, including a file that was uncommitted beforehand.\n- No dead ends: start from a folder with uncommitted work, from one with no test command, and from one needing trust; each reaches a started build using only on-screen actions.\n\nUse the suite's existing fixture-project helper and teardown. Run outside the hench sandbox when verifying."
acceptanceCriteria:
  - "Browser tests cover ask and build, keep a result and undo a result end to end with a stubbed agent"
  - "The undo test asserts a previously uncommitted file is restored"
  - "Each of the three no-dead-end starts reaches a started build without a terminal step"
  - "The tests leave no dashboard or agent process running after they finish"
priority: "medium"
tags:
  - "journey-redesign"
  - "tests"
blockedBy:
  - "ec8ffc35-2b24-4e96-b881-4637b74b705f"
  - "c0d47208-0ce8-4b95-84c9-59caf6679bda"
---
