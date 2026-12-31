---
"@n-dx/web": patch
---

The dashboard's running-task page now shows quick review (experimental, off by default).

The **Review** tab appears for any run with a quick review. While the step runs it names the current stage: reviewing, fixing, testing or checking. Afterwards it says whether the fix was kept, kept without a check, or undone, and why. Each finding is listed as fixed, left for later or not worth fixing, with the reason, and the section ends with the step's cost and time. The finished run's **Summary** tab carries the same result. A run whose process has died during the step reads as cut short, and its **Review** stage as stopped, although its record still says "running".

`GET /api/live/task/<id>` returns the run's saved `quickReview` block. Every path under the repository is relative in it, in messages too.
