---
"@n-dx/web": patch
"@n-dx/hench": patch
---

The dashboard's `Robot Wrangler` page and `Prepare task` dialog now turn quick review on or off (experimental, off by default).

In `Robot Wrangler`, a switch below the review modes saves `hench.quickReview.enabled`; while it is on, a row of buttons sets `hench.quickReview.reviews` from 1 to 5. It works with review Off, Self or Pair. A value `ndx config` refuses is refused with the same message.

`Prepare task` has a quick review field for one run, sent as `--quick-review` or `--no-quick-review`, and saves it on the task as `quickReview`. Turning it on sends the provider shown too, so a task saved with the CLI provider can use it in a project on the API provider. On the API provider both screens disable the control and say why; in `Robot Wrangler`, saving a change to the CLI connection enables it. Start Working writes it down with a task's other settings only when it is on and the run uses the CLI provider, so a later change to the project setting still reaches the task.

`ndx work --task=<id> --resolve .` lists the step under `resolved.quickReview`, and names the value the API provider skipped in `skipped`.

When a config file holds an invalid value, `Robot Wrangler` now shows the connection, model, review and quick review settings `ndx work` really uses: that file's whole setting is ignored, not only the invalid value. For quick review the page also says which file and value are ignored and what is used instead, and saving the switch or the number there saves both, which replaces an invalid value in the project config. A quick review change the next run would not use, because of such a value or because `.n-dx.local.json` sets the same key, is refused with the reason and nothing is written.
