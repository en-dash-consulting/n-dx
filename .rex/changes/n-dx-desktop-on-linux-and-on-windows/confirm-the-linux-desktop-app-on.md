---
id: "fbdee6c8-7077-497c-bb79-1c2086d40366"
type: "task"
title: "Confirm the Linux desktop app on Windows through WSL2 and document it"
slug: "confirm-the-linux-desktop-app-on"
shortTitle: "Desktop app confirmed on WSL2"
summary: "Checks that the Linux app works for people using n-dx on Windows, and tells them how to set it up."
description: "WSLg shows Linux windows on the Windows desktop for WSL2 (not WSL1), so no Windows build is planned. This needs a person with a Windows PC: it cannot be tested on the project's Mac or assumed from Linux CI.\n\nTry first from source, as soon as the Linux work lands, so a blocker is found before the package is built; repeat with the package.\n\n- Window opens, resizes and closes; sharp text on high-resolution screens; copy and paste with Windows; links open in the Windows browser; first-run setup finds ndx inside WSL2.\n- The app finds the hub and its credentials inside the same Linux system. A hub started in native Windows or another distribution is not found: say so plainly.\n- Measure start-up time and whether the window stays responsive.\n- Record the Windows and WSL versions tested and state the minimum from that and Microsoft's current documentation.\n- Add a \"Windows (WSL2)\" section to the Desktop docs page.\n\nIf WSLg is not good enough, stop and bring the findings back; a native window talking to a WSL2 hub would be a new change.\n\nSuggested model for the docs: Sonnet 5.5."
acceptanceCriteria:
  - "A person has completed the checklist on a real Windows PC with WSL2, with versions and results recorded"
  - "The docs say how to install and open the app under WSL2 and what the minimum versions are"
  - "Problems found are fixed or listed as known limits"
priority: "medium"
tags:
  - "desktop"
  - "linux"
  - "docs"
blockedBy:
  - "ffb9edaa-c51a-405d-98c1-c69c0dfefef9"
---
