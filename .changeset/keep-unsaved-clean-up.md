---
"@n-dx/hench": patch
---

A commit of an `ndx work --keep-unsaved` build no longer makes git delete an older version of a file that you have only staged.

Git can clean up by itself after a commit. During such a build it did not see what you had staged, and could delete a staged version more than two weeks old. Your own `git commit` then failed with "invalid object". Git now leaves that clean-up for your next ordinary commit.

A build also no longer says that its commit failed when git has made it. That happened when a `post-commit` hook printed more than 1 MB, or when something else ended git right after the commit.
