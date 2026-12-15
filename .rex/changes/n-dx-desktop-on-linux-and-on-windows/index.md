---
id: "5a01b9bf-5015-4d1b-989c-1dd8a4e4021b"
type: "change"
title: "n-dx Desktop on Linux and on Windows through WSL2"
slug: "n-dx-desktop-on-linux-and-on-windows"
shortTitle: "Desktop on Linux and WSL2"
summary: "Brings the desktop app to the other systems n-dx already supports: Linux, and Windows through its built-in Linux environment."
intent: "The desktop app should run where n-dx runs. The README lists macOS, Linux and Windows through WSL2 as supported, and says WSL2 \"runs as Linux\", so one Linux app serves both: under WSL2 it opens through WSLg, beside the hub and its credentials inside the same Linux system.\n\nScope (decided 2026-12-14): only platforms n-dx supports today. No native Windows app, Windows installer or Windows signing certificate while the README lists native Windows as experimental. Revisit if that status changes.\n\nComes after the Mac download for packaging and updates. The first task does not depend on it and can start early."
amends: [{"target":"d364ce64-0c5a-4c60-b99c-91094a43d2c1","delta":"modified","summary":"The desktop app runs on every platform n-dx lists as supported","criteria":{"add":[{"id":"desktop-supported-platforms","text":"The desktop app runs on each platform n-dx lists as supported: macOS, Linux, and Windows through WSL2."}]}}]
priority: "medium"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4"}
tags:
  - "desktop"
  - "linux"
---
