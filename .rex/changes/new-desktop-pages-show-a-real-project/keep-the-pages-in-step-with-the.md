---
id: "15c9289f-0a9b-4919-a538-4ac14d730977"
type: "task"
title: "Keep the pages in step with the project and send what is pressed"
slug: "keep-the-pages-in-step-with-the"
summary: "The pages follow the real project as it changes, and every button goes to the project's server and says plainly when something can't be done."
description: "`src/source/live.ts`: fetch the state from the project's own address, put it in the store as one replacement that keeps what has not changed (so a page does not flicker, lose focus or lose what is being typed), and refresh with If-None-Match: every 2 seconds while something is building and the page is visible, every 15 otherwise, at once after an act and when the window comes back, and never while hidden. Use the dashboard's own way of getting and renewing its session.\n\nActs: one `send(name, args)` that posts to the act path. While it is on its way the button says so and cannot be pressed twice. A refusal is said where the button was, with its ways on as buttons. The Graview store's policy refuses every local write that did not come from the server.\n\nStates of the whole app: first load (a quiet outline, not a spinner), the server stopped answering (a line that says so and that it keeps trying, with what is on screen left alone), a contract number the page does not know (reload once, then say an update is needed), and gaps. Buttons for acts missing from `can` are not drawn."
acceptanceCriteria:
  - "A change in the answer updates the page without losing focus, scroll position or typed words"
  - "No request is made while the page is hidden, and one is made when it is shown again"
  - "A refused act shows its sentence and its ways on beside the button that was pressed"
  - "When the server stops answering, what was on screen stays and one line says it is being retried"
  - "A button whose act is not in can is not in the page"
  - "Tests run against a fake server and cover each of these"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "1e6ccdd8-a748-496c-bf0b-af09caff5c16"
---
