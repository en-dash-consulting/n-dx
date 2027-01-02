---
id: "e710e894-8b1e-4f80-a0a8-0e76d2a8db93"
type: "task"
title: "The page of a build: Rex, the stages and the reviewers"
slug: "the-page-of-a-build-rex-the-stages-and"
summary: "Watching a build shows what is happening now, with Rex at work and the quick reviewers as they read, fix and check."
description: "Bring over the working page (`pages-build.tsx`, `stages.tsx`, the Rex scenes, `story.tsx`) and the list of builds.\n\nThe strip shows the stages this run has recorded and the one it is in; a stage that this run will not go through (no quick review, no second opinion) is not drawn. The reviewers are drawn as many as the record has, each reading, finished or never answered, with what it raised and what became of it. Use the quick review words in `docs/architecture/desktop-new-look.md`. Rex moves only while the build does and holds still under reduced motion. The log is one press away.\n\nTrouble: a failed, stuck, paused or queued build says which in the title, why in one sentence, and offers what is in `can`. How this came together (`story.tsx`) tells a finished build from its records: who built it, what the reviewers raised, what was fixed, how long, and the share of the plan when known."
acceptanceCriteria:
  - "Each recorded stage is drawn with its real name, and no stage that was not recorded"
  - "A run with quick review shows each reviewer and the outcome of each finding"
  - "A run without quick review shows no reviewer and no empty place for one"
  - "A failed, stuck, paused and queued build each say so in the title with one sentence of why"
  - "With reduced motion nothing moves"
  - "Tests draw each stage and each outcome from recorded answers"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "15c9289f-0a9b-4919-a538-4ac14d730977"
---
