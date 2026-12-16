---
id: "87bb8713-ddc7-4139-ad6c-831dcde16257"
type: "task"
title: "Confirm the Mac app's built-in ndx on a Mac"
slug: "confirm-the-mac-app-s-built-in-ndx-on"
shortTitle: "Mac app's built-in ndx confirmed"
summary: "Checks on a real Mac that the bundled ndx builds, signs, notarizes and starts the hub."
description: "The Mac side of the built-in ndx is written but has not run: package-mac.mjs puts dist-exe/darwin-<arch>/ndx at Contents/MacOS/ndx and signs it with the app's entitlements (allow-jit only). On a Mac: package:mac --dir for both architectures, the smoke test with --app, then a hub started by the app on an account with no Node.js or n-dx on PATH. With the first Developer ID build, confirm notarization accepts the nested ndx under the hardened runtime and that its V8 runs with allow-jit alone; if it needs allow-unsigned-executable-memory, give ndx its own entitlements file with the reason."
acceptanceCriteria:
  - "The packaged Mac app, both architectures, starts a hub with its own ndx on an account without Node.js or n-dx"
  - "A notarized build containing the ndx passes the release workflow's checks"
  - "On a Mac, ELECTRON_RUN_AS_NODE=1 with a script starts the app instead of running it (the fuses package:mac turns off)"
priority: "high"
tags:
  - "desktop"
  - "release"
blockedBy:
  - "7f788fec-ed7a-4dec-97d4-4a8215e397b0"
---
