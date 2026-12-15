---
id: "f2398b7d-b8b0-48bd-9aac-6d062c5fc4d9"
type: "task"
title: "The standalone ndx trusts an unpacked runtime without checking it, so planted code runs with the Mac app's grants"
slug: "standalone-runtime-is-trusted-without"
shortTitle: "Seal the Mac app's ndx runtime"
summary: "Code another program puts in ndx's runtime cache runs as n-dx Desktop on a Mac, with its privacy grants."
description: "Found by the security review of PR #1202 (verdict: should-fix, needs a decision). scripts/exe/launcher.cjs trusts `<cache>/<version>-<hash16>/` whenever its marker exists and never checks the unpacked files; on macOS the cache is ~/Library/Caches/n-dx/runtime. Unprivileged code running as the user edits node_modules/@n-dx/core/cli.js there; the next time the app spawns its built-in ndx or the hub starts a child, the planted code runs with n-dx Desktop as the responsible process and inherits its TCC grants (Documents, Desktop). Checking every file at every start is too slow (each n-dx child process starts the launcher).\n\nOption A (recommended by the review): unpack the runtime into the signed bundle at packaging (Contents/Resources/ndx-runtime/<version>-<hash16>/ with its marker) and have the app run ndx with NDX_EXE_CACHE there; the code signature and macOS App Management protect it. Cost: a running hub breaks after an app update, because Squirrel replaces the bundle and the hub's children point at the old runtime, so the app must restart the hub to finish an update, stopping runs in progress. Option B: keep the cache and accept the risk, documenting it.\n\nDecided 2026-12-15: no change in PR #1202. The risk is documented under Known limitations in packages/desktop/README.md, and the choice between A and B is handed to the macOS packaging PR (#1199, https://github.com/en-dash-consulting/n-dx/pull/1199#issuecomment-7746772932), to make with someone who can build and test on a Mac."
acceptanceCriteria:
  - "The decision between sealing the runtime and accepting the risk is recorded"
  - "If sealed: the Mac app runs ndx only from inside its signed bundle, and an update restarts the hub with the user told first"
priority: "medium"
tags:
  - "desktop"
  - "release"
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
