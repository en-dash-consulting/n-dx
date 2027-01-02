---
"@n-dx/web": patch
---

An app you start from the dashboard or the early preview at `/app/` is no longer ended by a slow git, and the preview always has a button that stops it.

- When git is slow or fails for a moment, apps that run in your other worktrees go on. Before, they were ended. An app still ends when its worktree is removed.
- While your app runs, a result's page has "Stop it" also while a tweak is built, after the result was set aside, and when the request is gone or the plan can't be read. Builds has "Stop your app".
- When your app can't be started at all, the page says so and you can try again. Before, nothing could be started in that project until `ndx start` was restarted.
- An address that ends in a bracket of its own, such as `http://localhost:3000/docs/Foo_(bar)`, opens whole.
