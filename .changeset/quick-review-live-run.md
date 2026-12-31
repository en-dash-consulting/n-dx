---
"@n-dx/web": patch
---

The dashboard's running-task page now shows quick review (experimental, off by default).

The **Review** tab appears for any run with a quick review. While the step runs it names the current stage: reviewing, fixing, validating or checking. Afterwards it says whether the fix was kept, kept without a check, or undone, and why. A failed fix that could not be undone reads as left in the working tree and not committed, with its files and saved patch. Files the reviewers were not shown are listed. Each finding is listed as fixed, left for later or not worth fixing, with the reason, and the section ends with the step's cost and time. The finished run's **Summary** tab carries the same result. A run whose process has died during the step reads as cut short, and its **Review** stage as stopped, although its record still says "running".

`GET /api/live/task/<id>` returns the run's saved `quickReview` block. Every path under the repository is relative in it, in messages and keys too, and its reviewer counts match the findings.
