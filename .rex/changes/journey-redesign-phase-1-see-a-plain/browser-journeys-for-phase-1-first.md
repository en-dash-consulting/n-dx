---
id: "30e14249-c69c-4da8-8a6a-d075bb6de078"
type: "task"
title: "Browser journeys for phase 1: first open and reading a project's state"
slug: "browser-journeys-for-phase-1-first"
shortTitle: "Phase 1 browser journeys: first open and reading state"
summary: "Automated walk-throughs that prove a newcomer's first steps keep working as the redesign grows."
description: "Add browser tests in the existing e2e UI suite for the journey flag on: Home shows the three lists on a fixture project with open, building and closed changes; Needs you shows and hides; Building renders steps from a recorded event stream; About lists areas and drills into one; the project menu opens About. Add one test with the flag off proving the landing page is unchanged.\n\nUse the suite's existing fixture-project helper and its teardown; do not add a second way to start a dashboard. Run the suite outside the hench sandbox when verifying, because process listing is refused inside it on macOS."
acceptanceCriteria:
  - "A browser test covers each of Home, Needs you, Building, About and the project menu with the flag on"
  - "One browser test proves the landing page is unchanged with the flag off"
  - "The tests leave no dashboard process running after they finish"
priority: "medium"
tags:
  - "journey-redesign"
  - "tests"
blockedBy:
  - "b7dcb3f6-1ba8-43e5-80e4-3d5bfe4ebc50"
  - "cce23bff-6229-4b4d-9679-1f581595574d"
  - "fb65fc38-4aae-4cc9-be30-3d614179447f"
  - "55180465-a001-4970-a3f9-afe04cce5fd6"
---
