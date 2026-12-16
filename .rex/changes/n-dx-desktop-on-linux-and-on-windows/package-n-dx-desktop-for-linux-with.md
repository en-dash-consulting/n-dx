---
id: "b5dd8006-dbe4-482e-89c1-301d0098e634"
type: "task"
title: "Package n-dx Desktop for Linux with updates"
slug: "package-n-dx-desktop-for-linux-with"
shortTitle: "Desktop Linux package with updates"
summary: "Gives Linux users a download that installs normally and keeps itself up to date, like the Mac version."
description: "Extend the Mac packaging, release workflow and update feed to Linux, x64 first and arm64 if it costs little.\n\n- Choose the format: `.deb` installs cleanly and adds a menu entry, under WSL2 too; AppImage covers other distributions but often needs FUSE. Start with `.deb` unless testing shows otherwise.\n- `electron-builder` does not sign Linux packages, so `electron-updater` installs them without a signature check by default. Decide how an update is verified beyond its checksum in the feed, such as a signature checked by the app before install, and record the decision. Do not ship automatic installs without one.\n- Same update rules as the Mac: restart only when the user agrees, checks can be turned off, hub and runs keep going.\n- Add the Linux download to the Desktop docs page.\n\nSuggested model: Opus 5.5."
acceptanceCriteria:
  - "The package installs, opens and uninstalls cleanly on a current Ubuntu LTS"
  - "Version N updates to N+1 after the user agrees, and a tampered package is refused"
  - "The packaged app passes the Linux smoke test"
  - "The docs page offers the Linux download"
priority: "medium"
tags:
  - "desktop"
  - "linux"
  - "release"
blockedBy:
  - "ffb9edaa-c51a-405d-98c1-c69c0dfefef9"
  - "99db54ed-0531-4e39-889a-aa76fe979101"
  - "39fb8b0e-2b88-4d86-8f0c-953c8f562bf2"
---
