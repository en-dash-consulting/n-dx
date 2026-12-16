---
id: "ffb9edaa-c51a-405d-98c1-c69c0dfefef9"
type: "task"
title: "Run the desktop app on Linux from source and drive it in CI"
slug: "run-the-desktop-app-on-linux-from"
shortTitle: "Desktop app runs on Linux, checked in CI"
summary: "Makes the desktop app work on Linux and adds an automated check that opens the real window, which nothing does for any platform today."
description: "- The window frame is Mac-only: `titleBarStyle: \"hiddenInset\"`, `trafficLightPosition` and the title strip's left padding in `shell.css`. Give Linux a standard frame or correct window controls.\n- Check the menu, shortcuts, single-instance lock, quit-on-close behaviour, theme following and the preferences folder on Linux.\n- Make the fixture and smoke script run on Linux.\n- Add a CI job on `ubuntu-latest` that runs the smoke test under a virtual display and uploads its screenshots. Follow the existing manual CI trigger. The job downloads the Electron binary itself; the other jobs still must not.\n- Keep Electron's own process sandbox on. Recent Ubuntu versions restrict the user namespaces it needs; solve that in the job's setup, not with `--no-sandbox` in the app.\n\nSuggested model: Opus 5.5."
acceptanceCriteria:
  - "The smoke test passes on Linux in CI and its screenshots are kept with the run"
  - "The window has working controls on Linux, and the Mac layout is unchanged"
  - "Electron's process sandbox stays on"
  - "The Mac smoke test still passes"
priority: "medium"
tags:
  - "desktop"
  - "linux"
  - "ci"
---
