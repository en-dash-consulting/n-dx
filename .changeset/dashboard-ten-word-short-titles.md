---
"@n-dx/web": patch
---

Dashboard rows and task links now name an item by its short title, else its full title; the plain-language summary no longer stands in for the title.

The open detail panel still shows the full title, and a row that shows a short title keeps the full title as its tooltip. An item with no short title shows its title whole, clamped by the row's layout, not cut to ten words. A stored short title longer than ten words is shown cut to ten. The rule covers the task tree, Ready to run, the change lists, task links (Rex dashboard, Runs, active tasks, task audit) and their context menu, the run queue and its add picker, the Inbox and its triage queue, the change lists on the Product map, an area and a capability, Live's running and Up next cards, the Sidecar work card, the token usage table's item rows and the dependency graph's labels. A run's own title on Runs and Live's Ready next tracks still show the full title.
