---
"@n-dx/core": patch
---

`ndx start` replacing an older hub now waits for it to hand its signed-in dashboard sessions over, so tabs stay signed in even when a project server is slow to answer.

It gave the old hub 1.5 seconds before stopping it, while the hand-over first collects paused runs from every project server. It now waits up to 30 seconds, as an update does. A hub too old to hand over still answers 404 and is replaced at once.
