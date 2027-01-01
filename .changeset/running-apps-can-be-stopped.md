---
"@n-dx/web": patch
---

An app you started from the dashboard or from the early preview at `/app/` keeps running until you stop it, and you can always stop it.

- When git is slow or fails for a moment, apps that run in your other worktrees are no longer ended. Only removing a worktree ends what runs there.
- While your app runs, a result's page has "Stop it" also while a tweak is built, after the result was set aside, and when the request or the plan can't be found. Builds has "Stop your app".
- When your app can't be started, the reason is shown and you can try again. Before, nothing could be started in that project until `ndx start` was restarted.
- An address that ends in a bracket of its own, such as `http://localhost:3000/docs/Foo_(bar)`, opens whole.
