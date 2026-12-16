---
"@n-dx/web": patch
---

Starting a task again while its paused loop waits in the hub queue keeps the loop's resume, so it continues as a loop once the update is done.

The hub acknowledges a paused run only once it is actually queued; one kept out by a fresh request for its task stays offered until that request has gone. The hub also removes `resume` from execute requests made through it: only its own replay of a paused run resumes one.
