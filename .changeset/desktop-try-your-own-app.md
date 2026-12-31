---
"@n-dx/web": patch
"@n-dx/llm-client": patch
---

The dashboard's run control now stops everything a command started, and nothing it started is left running when `ndx start` is stopped or killed.

- A command that ends before the app it started, such as `node app.js & sleep 1`, no longer leaves an app that nothing can stop. On Windows such an app can't be found, and the control goes on saying it runs.
- When the server is killed outright, the app ends with it and its port is free again. A small program of n-dx's own stands between the two and notices.
- An app that ignores the request to stop is ended by force a few seconds later.

A program that detached itself on purpose, as a daemon does, is not found once what started it is gone.

A result in the early preview at `/app/` can now start your project's own app and stop it again. "Start it" is above what was agreed. It runs the first command that serves the project, the same one the dashboard offers, and only in a folder whose settings you trust. While the app runs, the page links to its address on your computer. When it ends by itself, the page says why in one sentence and leads to what the app wrote: `?run=output` on a dashboard address opens the run control.

`spawnCli` in `@n-dx/llm-client` takes a new option, `treeKill`, which starts the command as the leader of its own process group.
