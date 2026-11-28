---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

`ndx work` refuses to start when n-dx's own config changed after the last run ended and no n-dx command wrote it, naming each path and never its content.

Action needed: after reviewing a hand edit to `.n-dx.json`, `.n-dx.local.json`, `.mcp.json`, `.claude/settings*.json` or `.codex/config.toml` made between runs, run `ndx work --accept-config-changes .` once.

A process a run starts can outlive it and write those files after the run's config backstop last put them back; the next run used to take that write as its baseline and apply it unreviewed. A run now records the files as it leaves them (in hench's gitignored `locks/` directory) and the next run compares. Saves through `ndx config`, `ndx init`, `hench config` and the dashboard's settings pages, and the pre-run prompt's stash or discard, move the record forward for what they write, so they are not flagged; a save on top of an unreviewed change leaves that change flagged. A file the backstop could not put back keeps the next run refused until it is accepted. Projects that have not run since this release are not checked until their first run ends.
