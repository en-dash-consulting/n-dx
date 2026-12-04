---
"@n-dx/web": patch
---

When the dashboard refuses a start because the repository is not trusted, the Trust banner now reappears at the top of the page with its `Trust this configuration` button.

The banner read the trust state once when the page loaded, so it stayed hidden when the state changed afterwards or after `Not now`, and the refusal named only `ndx trust .`. A refused start from a task's Start button, the Prepare task dialog or Ready to run now re-reads the state and shows the banner. The refusal message names the banner and both terminal commands, `ndx trust .` and `ndx trust accept .`.
