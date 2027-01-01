---
"@n-dx/core": patch
"@n-dx/hench": patch
---

Stopping `ndx work --keep-unsaved` with Ctrl-C, or closing its terminal, no longer leaves what the build staged behind without a word.

The first Ctrl-C stops the AI and the git n-dx started, waits for both, and then unstages the build's work and checks your files. The second ends the AI at once and leaves that clean-up five seconds. The third ends n-dx immediately. A terminal that closes, also at a question, and a `SIGTERM` count as the first one.

Until now n-dx could end before its own commit had, and a commit hook that stages everything then committed your unsaved files. A commit that was made counts as made when you stop a hook that runs after it: n-dx no longer says it failed, and keeps no copy because of it. Whenever n-dx ends without the clean-up, it now says that what the build staged may still be staged, and how to see its copy of your files. When its last commit can still hold files of yours that a commit hook added, it says to look at that commit before you share it.
