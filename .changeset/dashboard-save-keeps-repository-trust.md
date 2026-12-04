---
"@n-dx/web": patch
---

Starting a task or saving run settings from the dashboard no longer turns a trusted repository back into a restricted one.

Run settings saved on a PRD item are part of the execution config a user trusts, so the dashboard's own save moved the trusted digest: the first `Start Working` on a task saved its settings, and the next start was refused with "This repository's n-dx execution config has not been accepted on this machine". The save now records trust for the new config when the repository was unrestricted before it and nothing but that one item's run settings changed. A repository that was restricted before the save stays restricted, and config that changes alongside the save is not accepted with it. A run block committed to the repository or edited by hand still needs a review, as before.
