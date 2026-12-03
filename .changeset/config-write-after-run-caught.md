---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

`ndx work` refuses to start when n-dx's own config changed after the last run ended and no n-dx command wrote it, naming each path and never its content.

Action needed: after reviewing a hand edit to `.n-dx.json`, `.n-dx.local.json`, `.mcp.json`, `.claude/settings*.json` or `.codex/config.toml` made between runs, accept it once with `ndx config accept .` (no run is started) or `ndx work --accept-config-changes .`, or press Accept changes in the dashboard.

`ndx config accept [dir]` (also `hench config accept [dir]`) takes the files as reviewed without starting a run, and is refused while a run holds the config. In the dashboard, a start refused this way is answered before anything spawns: the error lists the changed files and offers Accept changes, which performs the same accept for exactly those files (refused while a run is active, and refused with the new list when the files changed again since they were shown); press Start again afterwards. Ready to run's Start now offers it too. When a run the dashboard started is stopped the same way after it began (a later task of a loop), the job tray and the Runs page show the failure with the changed files and Accept changes. The refusal's hint names both the flag and the command, and it carries the error code `NDX_CLI_CONFIG_CHANGED_SINCE_RUN`.

A process a run starts can outlive it and write those files after the run's config backstop last put them back; the next run used to take that write as its baseline and apply it unreviewed. A run now records the files as it leaves them, in the per-user ndx home (`~/.ndx/config-runs/`) where the agent's sandbox cannot write, and the next run compares; once a project has a record, a missing one refuses the run like a change. Saves through `ndx config`, `ndx init`, `hench config` and the dashboard's settings pages, and the pre-run prompt's stash or discard, move the record forward for what they write, so they are not flagged; a save on top of an unreviewed change leaves that change flagged. A file the backstop could not put back keeps the next run refused until it is accepted. Projects that have not run since this release are not checked until their first run ends.
