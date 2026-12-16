---
id: "cced7b55-aa6e-4aa1-a33a-bb8c483f67c4"
type: "task"
title: "Remove Electron's leftover permissions from the Mac app and correct the Node install advice"
slug: "remove-electron-s-leftover-permissions"
shortTitle: "Mac app permission and Node advice cleanup"
summary: "The packaged app should claim only the permissions it uses, and the setup screen should give an install command that works."
description: "Found by running the packaged app.\n\n1. **Info.plist.** `scripts/package-mac-model.mjs` and `package-mac.mjs` keep keys from Electron's template that n-dx Desktop does not use. Remove from the main app's plist (with `plutil -remove`, tolerating a key a future Electron no longer has): `NSAudioCaptureUsageDescription`, `NSBluetoothAlwaysUsageDescription`, `NSBluetoothPeripheralUsageDescription`, `NSCameraUsageDescription`, `NSMicrophoneUsageDescription`, and `ElectronAsarIntegrity` (it describes the `default_app.asar` the script deletes). Replace `NSAppTransportSecurity` with `{ NSAllowsLocalNetworking: true }` in place of `NSAllowsArbitraryLoads`: the hub is plain HTTP on 127.0.0.1 and everything else is HTTPS. Check the helper apps' plists for the same keys.\n2. **Permission requests.** Electron then must not ask for those permissions either: confirm the session permission handler in `src/main/desktop.ts` already denies everything but clipboard write, and add a test if none covers it.\n3. **Node advice.** `NODE_INSTALL_COMMAND` in `src/shared/setup-model.ts` is `brew install node@22`. That Homebrew formula is keg-only: it does not put `node` on PATH, so after following the advice the app still says Node is missing. Use `brew install node`.\n\nKeep the decisions in the pure model module with unit tests. Runs use --skip-test-gate; you cannot build the package in the sandbox, so the operator rebuilds and checks the plist."
acceptanceCriteria:
  - "The packaged app's Info.plist holds no camera, microphone, audio capture or Bluetooth text, no ElectronAsarIntegrity, and allows only local networking"
  - "The Node install command puts node on PATH"
  - "Unit tests cover the removed and replaced keys"
priority: "high"
tags:
  - "desktop"
  - "security"
---
