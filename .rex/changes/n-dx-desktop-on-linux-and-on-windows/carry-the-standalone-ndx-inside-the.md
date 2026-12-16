---
id: "7f788fec-ed7a-4dec-97d4-4a8215e397b0"
type: "task"
title: "Carry the standalone ndx inside the desktop app"
slug: "carry-the-standalone-ndx-inside-the"
shortTitle: "Desktop app carries its own ndx"
summary: "Puts n-dx, with Node.js built in, inside the app so users install nothing else."
description: "Both packaging scripts build the standalone ndx (scripts/build-exe.mjs) through scripts/standalone-ndx.mjs and put it in the app: Contents/MacOS/ndx, resources/ndx/ndx.exe. ndx-locate tries it after NDX_BIN and the saved choice, with no Node lookup and a two-minute first-run probe while it unpacks its runtime. On Windows the app runs a per-user copy per version, so a running hub never locks the app folder. build-exe now strips node.exe's Authenticode signature before injecting, so signtool can sign the result."
acceptanceCriteria:
  - "A packaged app finds and uses its own ndx with no Node.js or n-dx on PATH"
  - "Quitting the app leaves its hub running, and on Windows the app folder can still be replaced"
  - "The built-in ndx is signed with the app, and the release workflow checks it is in every artifact"
priority: "high"
tags:
  - "desktop"
  - "windows"
  - "release"
---
