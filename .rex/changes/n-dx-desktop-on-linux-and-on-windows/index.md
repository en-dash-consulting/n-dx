---
id: "5a01b9bf-5015-4d1b-989c-1dd8a4e4021b"
type: "change"
title: "n-dx Desktop on Linux and on Windows"
slug: "n-dx-desktop-on-linux-and-on-windows"
shortTitle: "Desktop on Linux and Windows"
summary: "Brings the desktop app to Linux and Windows, as a self-contained download that needs nothing else installed."
intent: "The desktop app should run where n-dx runs. The README lists macOS, Linux and Windows through WSL2 as supported, and says WSL2 \"runs as Linux\", so one Linux app serves both: under WSL2 it opens through WSLg, beside the hub and its credentials inside the same Linux system.\n\nScope (decided 2026-12-14): only platforms n-dx supports today. No native Windows app, Windows installer or Windows signing certificate while the README lists native Windows as experimental.\n\nScope revised 2026-12-15: a native Windows app is in scope after all, so the app can be distributed as an executable on macOS, Windows and Linux. It is a self-contained portable zip, unpacked and run with no installer and no admin rights: the app carries the standalone `ndx` executable (Node.js and n-dx inside, from scripts/build-exe.mjs), and so does the Mac app, so neither needs Node.js or n-dx installed. Windows updates open the release zip in the browser, because there is no Squirrel.Windows installer to update in place; that avoids a new dependency, the same reason `electron-builder` was dropped. Still open: the Windows signing certificate, whose key has to be held on hardware since June 2023, and an installer. The WSL2 route below stays as the way to run the Linux app on Windows.\n\nComes after the Mac download for packaging and updates. The first task does not depend on it and can start early."
amends: [{"target":"d364ce64-0c5a-4c60-b99c-91094a43d2c1","delta":"modified","summary":"The desktop app runs on every platform n-dx lists as supported","criteria":{"add":[{"id":"desktop-supported-platforms","text":"The desktop app runs on macOS, Linux and Windows (natively, and the Linux app through WSL2), from a download that needs nothing else installed."}]}}]
priority: "medium"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4"}
tags:
  - "desktop"
  - "linux"
  - "windows"
---
