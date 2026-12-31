---
"@n-dx/hench": patch
"@n-dx/web": patch
---

Quick review (experimental, off by default) now counts a problem that several reviewers reported once.

The fix session says which findings repeat an earlier one, and the run record keeps that as `sameAs` on the finding. Every finding stays in the record with its own outcome and reason. The run summary reads, for example, `2 problem(s) in 6 finding(s) from 3 of 3 reviewer(s)`, and `hench review pending` lists a repeated problem once, giving the other ids and titles. The dashboard's running-task page lists each problem once, with its other reports and their severities under it and how many reviewers reported it. Both show a problem by its report with the highest severity, then the strongest verdict.

On that page, a reason shown after a result now starts with a capital letter.
