---
id: "af30d030-b6f8-4c09-ac3c-157b290fe804"
type: "task"
title: "The contract for building, and an answer that lands only on its own question"
slug: "the-contract-for-building-and-an"
shortTitle: "Building contract, and answers that land only on their question"
summary: "The pages get the exact shape of what building will answer, before building works. An answer to a question that changed meanwhile is no longer saved under the new question."
description: "The part of `start and stop` (629baa69) that the pages need first. Two things, and no more: types in the contract, and `agree` with `question`. No build starts, no hench call, no new act is served.\n\nIn `packages/web/src/shared/app-contract.ts`, with exactly these words, because the pages keep an identical copy:\n\n- `agree: { id: string; done?: string[]; question?: string; answer?: string }`, with: \"Answers the open question, or says how anybody will know an idea is finished. `question` is the one `answer` answers, as the page showed it; when another one is open by now, nothing is saved.\"\n- `\"files-back\": { id: string }`, with: \"Puts the person's own files that a build changed back as they were. What stands there now is kept as well.\"\n- `\"files-fine\": { id: string }`, with: \"Says those files are fine as they are now, and lets go of the copy.\"\n- The act form of `WayOn` gets `note?: string`, with: \"What the person should know before pressing it. The page shows it beside the button as it is.\" The `open` form has none.\n- The refusal in `ActReply` gets `id?: string`, with: \"What was sent is saved as this request; only its build did not start. Without it, nothing was changed.\" No act sends it yet.\n- The comment of `save` gets, after \"starts it when `build` is true.\": \"When it is saved and can't be built, the refusal has its `id`, and its ways are those of `build-now` for it.\" Its arguments stay as they are.\n- `filesKept` is a field of a request's record, which the contract does not type. Nothing to add for it here.\n\n`agree` on the server (`act-args.ts`, `plan-acts.ts`):\n\n- `question` is compared inside the plan's own write, with the open question as the state answer gives it, spaces and line breaks aside. When it is another one: 409, `needs: \"changed-since\"`, \"The question changed while you were answering, so nothing was saved.\" Way: \"See the question\" opens `/ask/<id>`. `done` sent along is not saved either.\n- When no question is open any more: the refusal there is today, \"This request has no question waiting for an answer.\"\n- `question` without `answer` is a 400. Without `question` it behaves as today.\n- `ActRefused` has no `needs` yet: give it one the smallest way.\n\n`files-back` and `files-fine` are not served yet: they answer as every act this server does not have, and are not in `can`."
acceptanceCriteria:
  - "An answer sent with the question it answers is saved only when that question is still the open one; with another one open nothing is saved, not the finish line either, and the way on opens the question that is open now"
  - "The same question with other spaces or line breaks counts as the same"
  - "An answer without its question is saved as before"
  - "A question sent without an answer is refused as something that could not be read, and nothing is changed"
  - "files-back and files-fine are in the contract, answer that this server can't do that yet, and are not among what it says it can do"
  - "The contract file has the words given here and nothing else changed in it"
priority: "high"
source: "ndx-capture"
---
