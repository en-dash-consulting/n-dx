---
"@n-dx/web": patch
---

When the dashboard refuses a start because the repository is not trusted, the Trust banner now reappears at the top of the page with its `Trust this configuration` button.

Before, the banner checked trust once, when the page loaded. It stayed hidden if trust changed afterwards or after you pressed `Not now`, and the refusal named only `ndx trust .`.

Now a refused start from a task's Start button, the Prepare task dialog or Ready to run checks again and shows the banner. The refusal message names the banner and both terminal commands, `ndx trust .` and `ndx trust accept .`.
