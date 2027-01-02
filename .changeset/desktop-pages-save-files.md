---
"@n-dx/web": patch
---

The early preview at `/app/` now saves files you added in the project, so a build that needs one can go on without a terminal.

- When a build doesn't start over unsaved files, the page lists those that can be saved. One file has a button with its name. Of several none is chosen for you, and the button says how many it saves.
- When a build stopped because it copied an unsaved file, or the AI mentioned one in its last words, the page of the request and of the build offers to save it. After that, set the build's work aside and build again.
- A file that changed since the page showed it, or that has another version prepared in git, is saved only after you say so. One that git ignores is not saved. When a file changes while the project's own check runs, you can save the changed version or put yours back.
