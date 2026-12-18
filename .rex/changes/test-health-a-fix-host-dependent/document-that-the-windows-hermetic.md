---
id: "5cbd131e-4f57-4561-bcc3-490c0907c207"
type: "task"
title: "Document that the Windows hermetic PATH keeps node's directory, so a global ndx/rex beside node is not hidden"
slug: "document-that-the-windows-hermetic"
shortTitle: "Note the Windows hermetic PATH limit in TESTING.md"
summary: "The test harness hides globally installed n-dx commands from tests, but on Windows a version manager can put them where the harness still lets tests find them. This writes that limit down so nobody relies on a guarantee the harness does not give."
description: "Review finding 4 on #1207 (endash-shal's adversarial review, rated low, not worth a code fix now): on Windows the hermetic PATH (`tests/hermetic-harness.mjs`, around lines 426-427) keeps `dirname(process.execPath)`. With nvm-windows or fnm, `npm i -g @n-dx/core` puts `rex.cmd` and `ndx.cmd` in that directory, so a harnessed spawn that resolved `rex` or `ndx` by name would find a global install. The harness's code comment assumes global bins always land in `%APPDATA%\\npm`. No harnessed spawn resolves `rex` by name today, and the hostile profile, which would catch it, does not run on Windows. Docs only: say this in TESTING.md where the hermetic harness's allow-listed PATH is described (the \"A spawned CLI\" list), and correct the harness comment if it states the `%APPDATA%\\npm` assumption as fact. No behaviour change, no test change, no changeset (docs and a test-helper comment only)."
acceptanceCriteria:
  - "TESTING.md's description of the hermetic PATH says that on Windows node's own directory stays on PATH, and that a global `ndx`/`rex` installed beside node (nvm-windows, fnm) is therefore not hidden"
  - "The comment in `tests/hermetic-harness.mjs` no longer states as fact that Windows global bins always land in `%APPDATA%\\npm`"
  - "No code behaviour, test, skip or timeout changes; the instruction-file size budget and docs tests still pass"
priority: "low"
tags:
  - "test-health"
  - "docs"
  - "windows"
  - "review-followup"
---
