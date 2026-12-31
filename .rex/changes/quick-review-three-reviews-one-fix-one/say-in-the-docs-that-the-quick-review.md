---
id: "5147a340-468e-4eb0-8493-f23c3629d330"
type: "task"
title: "Say in the docs that the quick review pilot has started"
slug: "say-in-the-docs-that-the-quick-review"
shortTitle: "Docs say the quick review pilot has started"
summary: "The guides say the pilot is waiting. They should say it is running here, how long it lasts and how to turn quick review off."
description: "Docs only. Do not change any config file: the setting is turned on with `ndx config` right after this task, in the same pull request.\n\nIn `docs/analysis/quick-review-trials.md`, under \"The short answer\", replace the bullet that starts \"**The pilot has not started.**\". The new bullet says, in plain words:\n\n- The owner accepted the replay's result on 2026-12-31, and the pilot runs in the n-dx repository: quick review is on there for every `ndx work` run on the CLI provider.\n- It ends after four weeks or 20 runs with the step, whichever is later. Then the team decides whether to make it the default, keep it opt-in or remove it.\n- Everywhere else quick review stays experimental and off by default.\n\nKeep the bullet about the missed bar above it exactly as it is: the pilot started on a result that missed, and the page must keep saying so.\n\nIn the page's \"Limits\" section, add one bullet: the n-dx repository sets no `rex.test` command, so in the pilot a quick fix is tested only by the full test gate, and by nothing but the last reviewer when a run skips the gate.\n\nIn `docs/guide/configuration.md`, \"Quick review (experimental)\", change only the first sentence of the first paragraph, so it says quick review is experimental while it is piloted in the n-dx repository, and that its settings and flags may change.\n\nCheck `docs/packages/hench.md`, `docs/guide/dashboard-walkthrough.md` and `packages/hench/AGENTS.md` for a sentence that says the pilot has not started. Change such a sentence only if there is one.\n\nNo changeset: no published behaviour changes. No test asserts these sentences; do not add one."
acceptanceCriteria:
  - "The trials page says the pilot started on 2026-12-31 with the owner accepting the missed bar, how long it runs, and that quick review is off by default everywhere else"
  - "The trials page's Limits say what does and does not test a quick fix in this repository"
  - "The bullet about the missed bar is unchanged"
  - "No config file changes"
priority: "medium"
tags:
  - "quick-review"
  - "pr-6"
source: "ndx-capture"
---
