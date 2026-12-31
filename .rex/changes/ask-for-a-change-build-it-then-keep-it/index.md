---
id: "fe54ed19-3237-427b-8e03-01f7fee5dfc6"
type: "change"
title: "Ask for a change, build it, then keep it or take it out, without a terminal"
slug: "ask-for-a-change-build-it-then-keep-it"
summary: "A person can type what they want, see it understood, have it built, try it, and keep it or undo it, all from the desktop app."
intent: "Adds `POST /api/app/act/<name>` with the acts in the contract, and the pages that use them. Every refusal has a way on. Nothing is ever lost: undo adds a commit, it never rewrites history. Design: the prototype Ryan reviewed page by page (local copy at `.local_testing/prototype/`, not committed; its README says why each page is as it is). How it is built: `.local_testing/PLAN.md`. What goes between server and pages: `.local_testing/contract.ts`. Read all three first; PLAN.md wins on architecture."
acceptanceCriteria:
  - "A typed request is understood or asked about, saved, built and shown as a result without a terminal command"
  - "Undo puts the project's files back to what they were without that change, and Put it back brings it back, or says plainly why it can't and changes nothing"
  - "Every refusal says why in plain words and offers a way on"
  - "Nothing the acts do loses work that was not saved"
amends: [{"target":"9a692c44-f44d-43d1-b0f8-b173c2aa0860","delta":"added","summary":"Adds the path from a typed request to a result that is kept or taken out","criteria":{"add":[{"id":"ask-understood-first","text":"A request is restated, or one question is asked, before anything is saved or built."},{"id":"undo-loses-nothing","text":"Taking a change out adds a commit and never rewrites history; when that cannot be done cleanly it is refused and the folder is unchanged."},{"id":"refusals-have-a-way-on","text":"Every refusal says why in plain words and offers a way on that is not a command."}]},"proposed":"A person can type what they want in the desktop app, have it built, try it, and keep it or take it out, without a terminal and without losing work that was not saved.","under":"4d62fa6c-ad0d-4e1e-91f8-c2f1ebe696e7","title":"Ask, build, keep and undo from the desktop app","type":"capability"}]
priority: "high"
source: "ndx-capture"
---
