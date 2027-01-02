---
id: "a339c38e-824c-47ad-a703-c901feee6c83"
type: "task"
title: "Try a result, ask for a tweak, and put right what n-dx says"
slug: "try-a-result-ask-for-a-tweak-and-put"
summary: "A person can open their own app with the change in it, ask for a tweak, and correct what n-dx wrote about the project."
description: "`try-it` and `stop-trying` over the project's existing run-command slot. An optional `tryIt` on the project's record (the contract's `TryIt`) says stopped, starting, running with its local address, or failed with one sentence. It is on the project and not on a request because one folder has one thing running at a time (decided on 2026-12-31 with the pages' task 1fceb2b6, which reads it there). It is left out when no run command is configured or detected, or the folder is not trusted; the acts are then not in `can` either. Only local addresses are ever sent. Taking a run command's own words for an address or an error needs the same care as the state answer: no path of this computer, no token.\n\n`ask-tweak`: adds a step to the same request with the person's words and starts it like build-now; the result stays the same request, and its earlier steps stay saved. The step is written first. When its build is refused, the refusal has the request's `id` and the ways of `build-now` (as `save` with `build` in 629baa69), and asking again within a minute adds no second step. A refusal without an `id` saved nothing, and its ways carry `said`.\n\n`fix-finding` makes a request from a finding (or returns the one that exists); `mark-fine` records the finding as acknowledged the way the project already does. `limit-week` writes the project's weekly share only if a setting for it exists; if none does, leave it out of `can` and say so in the run's notes. `correct-project`, `correct-part` and `add-part` edit the product layer through rex: titles, statements, and a retired area for \"it doesn't have this\", which is brought back by the same act. They never touch code."
acceptanceCriteria:
  - "try-it starts the project's own app through the existing slot, and the answer carries its local address while it runs"
  - "tryIt is on the project's record, and is left out when the project has no known way to be tried or the folder is not trusted"
  - "ask-tweak adds one step to the same request and builds it; when the build is refused the step is there once, and the refusal has the request's id"
  - "Correcting changes the product layer only, and leaving a part out can be taken back"
  - "An act that cannot work in this project is missing from can"
  - "Tests cover each act and each refusal"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "629baa69-f8e3-450a-b4c4-14ab0de3d256"
---
