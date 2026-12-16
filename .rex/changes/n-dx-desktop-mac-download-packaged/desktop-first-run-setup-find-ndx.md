---
id: "d3b05bed-e248-48fd-ae4a-644c61dc4766"
type: "task"
title: "Desktop first-run setup: find ndx without a terminal, check its version, start the hub"
slug: "desktop-first-run-setup-find-ndx"
shortTitle: "Desktop first-run setup screen"
summary: "Someone who opens the app from Finder gets a working window or clear instructions, instead of being told to run a terminal command they may not have."
description: "Today the app assumes a terminal launch: it spawns `ndx` from PATH, only with `--project`, and otherwise shows \"ndx start .\" with Retry. An app opened from Finder does not inherit the shell's PATH, so `ndx` installed through nvm, Homebrew or pnpm is not found.\n\nBuild:\n- Locate `ndx`: `NDX_BIN`, then a saved choice, then PATH, then the user's login shell (bounded by a timeout, output treated as data). Keep every spawn in `src/main/hub-launch.ts`, the only module allowed to import `node:child_process`.\n- States on the connect screen: ndx missing, Node missing or older than 22, ndx too old, hub not running, ready. Each has one clear next step. Show the install command for the user to run; never install anything.\n- \"Start hub\" with a folder picker, running `ndx start <dir>`. Never `--replace-hub`, and never a stop route.\n- Version check: the hub's `GET /api/hub/health` already returns `build` (see `hubBuildIdentity`). Declare the oldest hub version the app supports. Below it, warn and say how to update; do not block pages that work.\n\nSuggested model: Opus 5.5."
acceptanceCriteria:
  - "Opened from Finder with ndx installed through nvm, Homebrew or pnpm, the app finds it and can start the hub on a chosen folder"
  - "Missing ndx, missing or old Node, an unsupported ndx and a stopped hub each show their own message and next step"
  - "The app installs nothing and never replaces or stops a hub"
  - "Unit tests cover locating ndx, each state and the version comparison"
priority: "high"
tags:
  - "desktop"
---
