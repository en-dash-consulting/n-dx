---
"@n-dx/web": patch
---

Dashboard rows and task links now name an item by its short title, else its title cut to ten words; the plain-language summary no longer stands in for the title.

The open detail panel still shows the full title, and every shortened name keeps the full title as its tooltip. A stored short title longer than ten words is shown cut to ten. Items with no short title need no change. Task links (Rex dashboard, Runs, active tasks, task audit) and the run queue's add picker follow the same rule as the task tree, Ready to run and the change lists.
