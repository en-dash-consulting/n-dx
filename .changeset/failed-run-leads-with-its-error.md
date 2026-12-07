---
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

A failed dashboard run now shows the error that stopped it first, and `ndx work` prints a changed model or vendor as a note, not a warning.

**The failure message.** Before, it quoted the run's output from the top, so `Warning: model changed since last run` read as the cause of a run that something else had stopped. Now it starts at the run's `Error` line, shows that line whole, and leaves out warnings printed before it.

**The model line.** It now reads `Note: model changed since the last run (was: X, now: Y). This run uses Y.` It is printed with the vendor and model header, and it also reports a changed vendor, alone or together with the model.

A changed model or vendor never stopped a run, and still does not.
