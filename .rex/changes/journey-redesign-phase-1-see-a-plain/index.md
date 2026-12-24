---
id: "477210a6-bb44-48e3-b4ff-72ae328880ce"
type: "change"
title: "Journey redesign phase 1 (See): a plain-language home that shows a real project's state, read-only"
slug: "journey-redesign-phase-1-see-a-plain"
shortTitle: "Journey redesign 1: See"
summary: "A new home screen that shows what is waiting, what is being built and what is done, in everyday words. It lets a first-time user open a real project and understand it without help, and it changes nothing in the project."
intent: "Phase 1 of the simplified user journey. The design source is the clickable prototype at `mockups/ndx-simple-desktop/index.html` (open it in a browser; \"Start slideshow\" walks every view). Roadmap: Settle, See, Do, Stay informed, Understand, Maintain, Switch over.\n\nDecisions already made by the product owner (2026-12-18):\n- There is no Simple/Advanced mode switch. The new layout is the standard; it sits behind a development flag, off by default, until the Switch over phase. Today's pages stay reachable at their current addresses.\n- Show only what needs attention or could change a decision. Good news is one checkmark; details are on request.\n- First testers are teammates on real projects; n-dx Desktop is the front door.\n- Vocabulary: change -> request, Inbox -> Ideas, run -> build, tokens -> cost. The vocabulary doc from phase 0 is authoritative once it exists.\n\nEverything in this phase is read-only: no page here creates, edits or starts anything. It reuses data the server already serves (Inbox changes, active runs, run event streams, attention lists, product areas). Build in the `packages/web` viewer; Desktop loads the dashboard, so it gets the pages without a second implementation.\n\nCheckpoint at the end of the phase: a first-time user can install Desktop, connect an AI, open the sample project and say what the project is and what is happening, without asking anyone."
acceptanceCriteria:
  - "With the development flag on, opening a project lands on the new Home; with it off, the dashboard behaves exactly as before"
  - "Home, Building, Needs you and About all render from a real project's data with no scripted values"
  - "No page added in this phase writes to the PRD, starts a run or changes a file"
  - "Every page that exists today is still reachable at its current address"
  - "The phase 1 browser journeys pass"
amends: [{"target":"plain-language-home","delta":"added","summary":"Adds a home screen that shows a project's state in everyday words","criteria":{"add":[{"id":"home-three-lists","text":"Home shows requests as three lists: Ideas, Building and Done"},{"id":"home-needs-you","text":"Anything waiting on the user appears in one Needs you strip, and the strip is absent when nothing is waiting"},{"id":"home-plain-words","text":"Pages in the journey use the agreed vocabulary and show no command-line text"},{"id":"home-about","text":"An About page states what the project is and lists what it does by area"}]},"proposed":"The dashboard opens on a home screen that tells a first-time, non-technical user what is waiting on them, what is being built and what is done, in everyday words, and shows detail only on request.","under":"4d62fa6c-ad0d-4e1e-91f8-c2f1ebe696e7","title":"Plain-language home","type":"capability"}]
priority: "high"
tags:
  - "journey-redesign"
  - "phase-1"
---
