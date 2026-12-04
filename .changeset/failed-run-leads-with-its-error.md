---
"@n-dx/web": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

A failed dashboard run now reports the error that stopped it first, and `ndx work` prints a changed model or vendor as a plain note.

The failure message quoted the run's output from the top, so `Warning: model changed since last run` read as the cause of a run that something else had stopped. The message now starts at the run's `Error` line, whole, and leaves out warnings printed before it.

The change line is now `Note: model changed since the last run (was: X, now: Y). This run uses Y.` It is printed with the vendor and model header, not as a warning, and it also reports a changed vendor, alone or together with the model. A run was never stopped by a changed model or vendor, and still is not.
