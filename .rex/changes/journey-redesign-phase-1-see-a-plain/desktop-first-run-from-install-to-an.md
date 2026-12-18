---
id: "297aa5a5-45de-479c-ba22-db00fa4f87fd"
type: "task"
title: "Desktop first run: from install to an open project with one next step at a time"
slug: "desktop-first-run-from-install-to-an"
summary: "Makes the first minutes in the Desktop app lead a newcomer from a fresh install to an open project, one clear step at a time."
description: "Desktop is the front door for new users. Review the first-run path in `packages/desktop` (`src/shared/setup-model.ts`, `src/renderer/shell.ts`, the connect screen) against the prototype's first-visit screen and close the gaps so a first-time user goes: AI connected (or one action to connect it) -> pick the sample or a folder -> one consent -> the project opens.\n\nKeep the existing rule \"one state, one next step\". No step shows a terminal command as the way forward. When the journey flag is on for the opened project, the dashboard lands on the new Home; the sample project created from Desktop has the flag on.\n\nDo not change how the hub is launched or how sign-in works. Read `packages/desktop/AGENTS.md` first if it exists. Note in the PR any step that still needs a terminal and why."
acceptanceCriteria:
  - "From a state with no project, a user reaches an open sample project using only on-screen actions"
  - "Each first-run state offers exactly one primary next step"
  - "No first-run screen presents a terminal command as the next step"
  - "The sample project created from Desktop opens on the new Home"
  - "Unit tests cover each first-run state in the setup model"
priority: "high"
tags:
  - "journey-redesign"
  - "desktop"
blockedBy:
  - "b984f2d1-eba9-4cff-869d-0e51bb188bc1"
---
