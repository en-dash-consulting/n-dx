---
id: "85a0b741-ee4b-4b1b-9eb5-6f0296e227bb"
type: "task"
title: "Trust: carry it forward for changes the user makes in the dashboard"
slug: "trust-carry-it-forward-for-changes-the"
shortTitle: "Trust carry-forward for dashboard edits"
summary: "Stops n-dx asking for trust again after the user's own action in the app, while still asking when something else changes what gets run."
description: "Security-sensitive. Decided by the product owner: a request made in the dashboard may skip the re-trust prompt when trust was already applied to that worktree.\n\nFirst read how trust works today: the trust store under the per-user n-dx home (`trust/`), `ndx trust accept`, the digest it records, what the digest covers, and where a run checks it. Write the findings at the top of the PR.\n\nThen implement the narrowest rule that removes the stall: when the dashboard itself writes a trust-covered file as the direct result of a user action in the UI (for example saving a setting), and the worktree's trust was valid immediately before that write, re-record trust for the new digest in the same operation. Do not carry trust forward when the covered content was changed by anything else: a build, a git pull or checkout, a hand edit, or another process. Those still prompt.\n\nWhen a prompt is needed, show it in the dashboard as a plain screen (what changed, in words, and Accept or Not now) instead of an instruction to run a command.\n\nStop and report instead of implementing if the trust design makes \"changed by the UI\" impossible to distinguish reliably from other changes; in that case propose options in the PR and leave the behaviour unchanged. The tracked `.n-dx.json` must not be able to grant trust."
acceptanceCriteria:
  - "A trust-covered change written by the dashboard on a user action, in a worktree whose trust was valid just before, needs no new prompt"
  - "The same content changed by a build, by git or by hand still requires acceptance, with a test for each"
  - "A worktree that was never trusted is never trusted by this path"
  - "A needed prompt is shown in the dashboard with what changed and Accept or Not now, and no terminal command"
  - "A tracked config file cannot grant or extend trust"
  - "The PR opens with a written account of what the trust digest covers and where it is checked"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "journey-redesign"
  - "security"
  - "trust"
---
