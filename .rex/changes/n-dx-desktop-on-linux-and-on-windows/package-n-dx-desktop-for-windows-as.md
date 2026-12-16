---
id: "942e0530-f2e9-416e-9006-68cb9d2b8ae2"
type: "task"
title: "Package n-dx Desktop for Windows as a self-contained zip"
slug: "package-n-dx-desktop-for-windows-as"
shortTitle: "Package the desktop app for Windows"
summary: "Gives Windows users a zip they unpack and run, with n-dx inside, following the Mac packaging."
description: "`pnpm --filter @n-dx/desktop package:win` (scripts/package-win.mjs, pure decisions in package-win-model.mjs): Electron through `@electron/get` checked against its checksums, zips by Windows' own tar.exe, icon and version resource by rcedit downloaded from its release and pinned by SHA-256, Authenticode by signtool with a certificate picked by thumbprint. No new dependency. The window gets Windows' own caption buttons (titleBarOverlay in the strip's colours); updates open the release zip in the browser. desktop-release.yml gains a windows job and one publish job; a `platforms` input keeps Mac-only releases possible."
acceptanceCriteria:
  - "One command on Windows produces a zip per architecture holding n-dx Desktop.exe with the Rex icon and version details"
  - "The packaged app passes the smoke test against the fixture hub"
  - "The app starts a hub on a machine with neither Node.js nor n-dx installed"
  - "No new dependency"
priority: "high"
tags:
  - "desktop"
  - "windows"
  - "release"
---
