---
"@n-dx/rex": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

A task can save its own quick review choice (experimental): `quickReview: true` or `false` in its `run` block, through `add_item`, `edit_item` or `rex update --run`.

The saved value outranks `hench.quickReview.enabled` and loses to `--quick-review` / `--no-quick-review`. A saved `false` turns the step off for that task. On the API provider a saved `true` is skipped with a warning naming the task, and the run goes on. `ndx work --task=<id> --resolve .` names `task.run` as the source. The number of reviewers stays a project setting, and a task saved without the key runs as before. Saving other settings from the dashboard's Prepare task keeps the task's choice.
