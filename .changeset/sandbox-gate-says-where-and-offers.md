---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

When no OS sandbox is usable, `ndx work` and the dashboard now name the file that turns the sandbox off and offer to write it.

An unattended run (`--auto`, `--loop`, or any run the dashboard starts) does not start where no sandbox is usable. On Windows that is always. That rule is not new; what changes is how the refusal reads and how you get past it. It used to print as `Error [unexpected error]` and named `.n-dx.local.json` without saying where that file is or that it may not exist.

**In a terminal**

- The error is now `Error [sandbox gate]`. It gives the file's full path, says whether the file exists, and lists the ways forward.
- Before the run starts, `ndx work` asks whether to turn the sandbox off, and writes the file if you say yes. It does not ask under `--yes`, in CI, or when output is not a terminal.

**New setting commands**

- `ndx config sandbox.mode off .` writes the setting to `.n-dx.local.json`, creating the file when it is missing.
- `ndx config sandbox.mode on .` turns the sandbox back on.
- `ndx config sandbox.network none .` or `allow` sets the network reach of sandboxed commands.

**In the dashboard**

A start that would stop at the gate is refused before anything runs. The refusal shows a **Turn the sandbox off…** button. Its dialog names the file, the setting and what it means, and writes only when you confirm. You then start the task again.

**Limits**

- With the sandbox off, agent commands run with your full user permissions.
- Nothing is written when git tracks `.n-dx.local.json`, because a sandbox setting in a tracked file is ignored.
