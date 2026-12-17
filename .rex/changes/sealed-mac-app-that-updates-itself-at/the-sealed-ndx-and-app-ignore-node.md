---
id: "b425c1b1-e5d6-4e04-b2e9-b00b05524b9e"
type: "task"
title: "The sealed ndx and app ignore Node variables that load outside code"
slug: "the-sealed-ndx-and-app-ignore-node"
description: "Two gaps found by trying the packaged app from 52609e46 under a hostile environment.\n\n1. The app removes NODE_OPTIONS before it starts n-dx, but the sealed Contents/MacOS/ndx still honours it when run directly: NODE_OPTIONS=\"--require evil.js\" \".../Contents/MacOS/ndx\" --version runs evil.js inside the signed program. In scripts/build-exe.mjs set the SEA config's execArgvExtension to \"none\" for the sealed build only (buildBlob with sealed: true); the standalone ndx keeps today's behaviour. If the Node that builds it does not support the option, fail the sealed build and say which version is needed, never drop it silently. Extend packages/desktop/scripts/sealed-runtime.mjs --check, which already runs the packaged ndx, to run it with NODE_OPTIONS preloading a marker script and fail if the marker appears.\n\n2. Electron's main process honours NODE_COMPILE_CACHE from the environment, so it can read compiled code from outside the bundle. In the generated Info.plist (packages/desktop/scripts/package-mac-model.mjs) add LSEnvironment with NODE_DISABLE_COMPILE_CACHE=1, which applies when macOS opens the app. Add NODE_DISABLE_COMPILE_CACHE to the app's packaging check.\n\nState both in packages/desktop/AGENTS.md in a line or two. No changeset for @n-dx/desktop."
acceptanceCriteria:
  - "NODE_OPTIONS cannot load a script into the packaged Mac app's ndx, and package:mac and the release verify step fail if it can"
  - "The standalone ndx still honours NODE_OPTIONS"
  - "The packaged app's Info.plist disables Node's compile cache"
priority: "high"
run: {"tier":"standard","models":{"claude":"claude-sonnet-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md first and keep it true. Test only with a temporary NDX_HOME and spare ports, never the hub on 3117. Do not run ndx trust, ndx-use or ndx-update. Run only the scoped tests you touch."}
---
