---
"@n-dx/web": patch
---

Stop on a run paused for an update now keeps it stopped, even when the hub had already queued it to resume after the update.

Each sweep compares the hub's queued resumes with the paused runs every project server still holds, and forgets the ones that were stopped, so the queue handed to the updated hub no longer brings them back.
