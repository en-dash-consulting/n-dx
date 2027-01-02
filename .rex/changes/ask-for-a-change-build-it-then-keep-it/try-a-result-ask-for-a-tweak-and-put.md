---
id: "a339c38e-824c-47ad-a703-c901feee6c83"
type: "task"
title: "Ask for a tweak of a result"
slug: "try-a-result-ask-for-a-tweak-and-put"
summary: "A person asks for one more thing on a result, and it is built as a step of the same request."
description: "`ask-tweak`: adds a step to the same request with the person's words and starts it like build-now; the result stays the same request, and its earlier steps stay saved. The step is written first. When its build is refused, the refusal has the request's `id` and the ways of `build-now` (as `save` with `build` in 629baa69), and asking again within a minute adds no second step. A refusal without an `id` saved nothing, and its ways carry `said`.\n\nTrying the app is 'Start the project's own app, and stop it again' and correcting is 'Put right what n-dx says about the project', both tasks of this change that wait for nothing."
acceptanceCriteria:
  - "ask-tweak adds one step to the same request and builds it; when the build is refused the step is there once, and the refusal has the request's id"
  - "An act that cannot work in this project is missing from can"
  - "Tests cover the act and each refusal"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "629baa69-f8e3-450a-b4c4-14ab0de3d256"
---
