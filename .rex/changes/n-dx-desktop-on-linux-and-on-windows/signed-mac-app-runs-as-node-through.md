---
id: "0519b7ba-2163-4662-a8ff-34758ba1f1eb"
type: "task"
title: "The signed Mac app runs as Node.js through ELECTRON_RUN_AS_NODE, NODE_OPTIONS and --inspect"
slug: "signed-mac-app-runs-as-node-through"
shortTitle: "Mac app's Electron fuses off"
summary: "The notarized Mac app keeps Electron's default fuses, so anyone can use it to run their own script under its signature."
description: "Found by the security review of PR #1202 (verdict: should-fix; predates the Windows work, which already turns these fuses off). package-mac.mjs never changes Electron's fuses, so `ELECTRON_RUN_AS_NODE=1 \"n-dx Desktop.app/Contents/MacOS/n-dx Desktop\" evil.js` runs evil.js as the Developer-ID-signed, notarized app, which inherits whatever privacy (TCC) grants the user gave n-dx Desktop. Fix: run package-win-model.mjs's disableFuses on `Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework` before signing (a byte patch, no new dependency). The smoke test drives the app through Chromium's --remote-debugging-port, which no fuse governs."
acceptanceCriteria:
  - "package:mac turns RunAsNode, NODE_OPTIONS and --inspect off in Electron Framework before it signs"
  - "A unit test fails if the patch or its place in the sign order is removed"
  - "On a Mac, ELECTRON_RUN_AS_NODE=1 with a script starts the app instead of running the script, and the smoke test passes"
priority: "medium"
tags:
  - "desktop"
  - "release"
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
