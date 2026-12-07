---
"@n-dx/web": patch
---

Starting a task or saving run settings from the dashboard no longer turns a trusted repository back into a restricted one.

Before, the first `Start Working` on a task saved its run settings, and the next start was refused with "This repository's n-dx execution config has not been accepted on this machine". The dashboard's own save counted as an unreviewed config change.

Now a save from the dashboard keeps the repository trusted when both of these hold:

- The repository was trusted before the save.
- Nothing changed except that one item's run settings.

Everything else still needs a review, as before: a repository that was already restricted stays restricted, other config that changes alongside the save is not accepted with it, and run settings committed to the repository or edited by hand are not trusted automatically.
