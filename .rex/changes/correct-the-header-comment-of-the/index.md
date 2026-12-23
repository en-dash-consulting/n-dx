---
id: "0b8f6d64-ad60-49de-921c-48602544f45d"
type: "change"
title: "Correct the header comment of the macOS test list"
slug: "correct-the-header-comment-of-the"
summary: "The note at the top of the list of Mac tests misstates what the audit found. Correcting it helps the next person decide what belongs on the list."
intent: "In scripts/lib/macos-tests.mjs, the second paragraph of the file's header comment says the audit \"found none that runs only on macOS's other legs\", which makes no sense. The audit found that every one of the 2,260 test files runs on Linux, macOS and Windows, and that only twelve individual tests run on a Mac alone. Rewrite that paragraph to say so, briefly, and keep its list of what a Mac can break. Change only that comment: no code, no other file."
acceptanceCriteria:
  - "The comment says every test file runs on all three systems and only twelve individual tests run on a Mac alone"
  - "Nothing but that comment changes"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "low"
discoveredFrom: {"item":"983b42e5-ed53-4bb8-92fd-9c01910b3aaa"}
tags:
  - "ci"
  - "macos"
source: "conversation"
---
