---
id: "15c9289f-0a9b-4919-a538-4ac14d730977"
type: "task"
title: "Keep the pages in step with the project and send what is pressed"
slug: "keep-the-pages-in-step-with-the"
summary: "The pages follow the real project as it changes, and every button goes to the project's server and says plainly when something can't be done."
description: "`src/source/live.ts`: fetch the state from the project's own address, put it in the store as one replacement that keeps what has not changed (so a page does not flicker, lose focus or lose what is being typed), and refresh with If-None-Match: every 2 seconds while something is building and the page is visible, every 15 otherwise, at once after an act and when the window comes back, and never while hidden. Use the dashboard's own way of getting and renewing its session.\n\nActs: one `send(name, args)` that posts to the act path. While it is on its way the button says so and cannot be pressed twice. A refusal is said where the button was, with its ways on as buttons. The Graview store's policy refuses every local write that did not come from the server.\n\nStates of the whole app: first load (a quiet outline, not a spinner), the server stopped answering (a line that says so and that it keeps trying, with what is on screen left alone), a contract number the page does not know (reload once, then say an update is needed), and gaps. Buttons for acts missing from `can` are not drawn.\n\n**What the real answer showed (it is merged: `packages/web/src/server/app/`).** This repository's own answer is 1,202 records, 1,210 links and 622 KB; a copy is at `.local_testing/real-state.json` (ignored by git, never commit it or a name from it). Checked against `src/domain/schema.ts`, two things do not fit, and the store does not check what it is given, so nothing said so:\n\n- A request's `done` arrives as one text with a line for each finish line, as the prototype declared it. The pages declare a list and cast the text to one. Declare it as text again and split it in one place, `src/ui/model.ts`; pages go on reading `done: string[]`. Put the fixture right too.\n- The project arrives with `open` and `firstKept`, which the pages no longer declare. Put both back as optional fields.\n\nAdd a root test that holds an answer made by the server's own `composeState` to the pages' own record definitions, strictly: no unknown field, no wrong type, no link the pages do not declare. It must fail on today's `done`. Use an invented plan in the test.\n\n`can` is empty until the acts exist, so with a real server no act button is drawn. Everything here must work against the fake server.\n\nDo not run `pnpm install` and do not add or change a dependency; if one is truly missing, stop and say which. The prototype holds port 5710. Prefer single commands over long chains, which need approval here."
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
