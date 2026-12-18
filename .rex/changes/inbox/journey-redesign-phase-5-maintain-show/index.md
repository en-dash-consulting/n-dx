---
id: "f80d497d-8d05-4bfa-9daa-4556bfdae56c"
type: "change"
title: "Journey redesign phase 5 (Maintain): show what n-dx has running on this computer and clean up leftovers"
slug: "journey-redesign-phase-5-maintain-show"
shortTitle: "Journey redesign 5: Maintain"
summary: "Placeholder. Shows every process, server and working copy n-dx has started and what owns it, and offers a safe cleanup for anything left behind."
intent: "Placeholder for phase 5 of the simplified user journey. No tasks yet: the product owner wants to design this together before it is planned. Design source: `mockups/ndx-simple-desktop/index.html` (This computer, Ports, Cleanup).\n\nFindings to start from (2026-12-18, one developer machine): 28 parentless n-dx processes that no registry tracked, a hub running code from a deleted folder, and 49 worktrees of which 23 had nothing to lose and 9 held the only copy of some work. A view built only on n-dx's own records looks clean, so the design joins the records with what the machine reports. Draft rules: a process is a leftover when it has no living parent, is in no registry and its target folder is temporary or missing; a working copy is safe to remove only when it is clean and everything in it is already in main; age protects a working copy and never condemns one; processes are stopped before folders are removed. Open questions: the guard window for \"in use\", whether cleanup may ask GitHub for pull-request state, and how an outdated hub is restarted."
priority: "low"
tags:
  - "journey-redesign"
  - "phase-5"
  - "placeholder"
---
