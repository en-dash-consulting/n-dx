---
id: "f89ab3c6-303c-44f8-bb72-0684c95b8c6d"
type: "task"
title: "The pages for asking, the result, keeping and undoing"
slug: "the-pages-for-asking-the-result"
summary: "Asking, checking the result against what was agreed, keeping it and undoing it, all in the new app."
description: "Bring over, on the contract's acts: Ask (`ask.tsx`: is this right, one question, several things, it is here already, a question answered in place), the result and kept pages (`pages-build.tsx`), the undo question, the corner message and Set aside (`undo.tsx`), correcting About, and the tweak box.\n\nAsk: while the server reads, say so after half a second; the words typed are never lost, not on an error and not on a reload. The draft's lines can be edited, added to and taken away before Build now.\n\nResult: the agreed list first, each line ticked by a test or the person's own to tick; the header says all checks passed only when every line is a test's and passed. Try it opens the project's own app in the page when it allows framing and in the browser otherwise. What changed is the build's own words. Where it is: only on this computer, or on the shared copy; never who can see it. Problems the review left are listed with what they mean.\n\nUndo asks first for a kept change, says what comes out, and afterwards stays in the corner with Put it back until it is answered. Every refusal is said where the button was.\n\nTrust (`/trust`): the page the need `trust` opens. It says in plain words what this project's settings let the AI do that is wider than normal, one line for each, and has one button that records the person's trust. Afterwards it leads back to the build that was waiting.\n\n- It reads `GET /api/trust` (`findings`, each with `severity`, `message` and `values`; `digest`) and records trust with `POST /api/trust/accept`. Only the person's press on this page does that: no act does, and nothing presses it for them.\n- The `message` of a finding is written for a developer. Say each `code` in the page's own words, with its `values` below it as they are. A code the page does not know is still shown, as \"Something else that is wider than normal\", with its values.\n- The route records the settings as they are at that moment and not the ones that were shown. So the page reads them again when the button is pressed: when `digest` is no longer the one it showed, it records nothing and shows the new list.\n- When the build was refused because the settings changed since the last build, the same page shows which files changed and accepts exactly those (`POST /api/hench/config/accept` with `paths`). A 409 there brings the new list.\n- When nothing is wider than normal, or the reading failed, it says so and has no button."
acceptanceCriteria:
  - "A person can go from typing to a kept result, and undo and put it back, with the keyboard alone, over a fake server"
  - "Typed words survive an error and a reload"
  - "The header claims all checks passed only when every agreed line was checked by a passing test"
  - "Taking out a kept change asks first; the message with Put it back stays until answered and has the focus"
  - "Each refusal in the contract's Need list has a drawn page in the tests"
  - "The trust page lists everything that is wider than normal in plain words, and only a press on it records trust"
  - "Settings that changed between showing the trust page and the press are shown again, and nothing is recorded"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "0507f0b4-3cd2-4d55-86ad-ed3a51dede75"
  - "c68a62c5-4673-4bb9-8699-0dca02180688"
  - "e710e894-8b1e-4f80-a0a8-0e76d2a8db93"
---
