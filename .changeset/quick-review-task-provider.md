---
"@n-dx/hench": patch
---

`ndx work --quick-review` now checks the provider the task itself resolves to, so a task saved with `provider: "cli"` runs its quick review in a project on the API provider.

Before, that run was refused while `--resolve` said it would work. A task that does resolve to the API provider is still refused with the same message, now before it is claimed, and the refusal ends a `--loop`, `--iterations`, `--epic-by-epic` or `--auto` run. `--provider=api --quick-review` is refused at once. The first task a run would take, named or not, is checked before `--reset-deferred` or the planning commit writes anything. A queued task another worktree holds is passed over rather than refused.
