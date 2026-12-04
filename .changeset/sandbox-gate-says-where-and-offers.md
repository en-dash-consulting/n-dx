---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

When no OS sandbox is usable, `ndx work` and the dashboard now name the file that turns it off and offer to write it.

An unattended run (`--auto`, `--loop`, or any run the dashboard starts) does not start where no sandbox is usable, which on Windows is always. The refusal used to print as `Error [unexpected error]` and named `.n-dx.local.json` without saying where that file is or that it may not exist.

- **In a terminal**, the error is now `Error [sandbox gate]`. It gives the file's full path, says whether the file exists, and lists the ways forward. Before the run starts, `ndx work` asks whether to turn the sandbox off and writes the file if you say yes. It does not ask under `--yes`, in CI, or when output is not a terminal.
- **`ndx config sandbox.mode off .`** is new. It writes the setting to `.n-dx.local.json`, creating the file when it is missing. `ndx config sandbox.mode on .` turns it back on, and `sandbox.network` takes `none` or `allow`.
- **In the dashboard**, a start that would stop at the gate is refused before anything runs. The refusal shows a **Turn the sandbox off…** button; its dialog names the file, the setting and what it means, and writes only when you confirm. You then start the task again.

Nothing is written when git tracks `.n-dx.local.json`, because a tracked file's sandbox setting is ignored. With the sandbox off, agent commands run with your full user permissions.
