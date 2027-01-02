---
"@n-dx/web": patch
---

The early preview at `/app/` now saves files you added in the project, so a build that needs one can go on without a terminal.

- When a build doesn't start over unsaved files, the page lists those that can be saved. One file has a button with its name. Of several none is chosen for you, and the button says how many it saves. The page then says that they are saved.
- When a build stopped because it copied an unsaved file, or the AI mentioned one in its last words, the page of the request and of the build offers to save it. After that, set the build's work aside and build again.
- A file that changed since the page showed it, or that has another version prepared in git, is saved only after you say so. So is one you took out of the project in git, as people do with passwords. One that git ignores is not saved.
- When a file changes while the project's own check runs, you can save the changed version or put yours back. When that check refuses, the page says which files it stopped, or that it is about the words of the change.
- Saving what a finished build left no longer lets git delete files you had only staged more than two weeks ago.
