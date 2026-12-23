---
id: "296a5bfd-25d5-4b7a-a90d-f8274efca257"
type: "task"
title: "Choose a protected Windows install for companies"
slug: "choose-a-protected-windows-install-for"
shortTitle: "Protected Windows install"
summary: "The Windows zip can be changed by any program the user runs. An installer into Program Files would protect it the way the Mac app is protected."
description: "The portable zip and the per-user copy of ndx.exe are writable by the user's own programs. Decide between a machine-wide MSI into Program Files (needs an administrator, fits company deployment tools) and MSIX (protected and self-updating, but limits where the app may write). Then run ndx in place from there with its runtime unpacked at packaging, and reuse the quiet-moment update flow. Needs the Windows signing certificate first, and a Windows machine to test on."
acceptanceCriteria:
  - "The installer choice is recorded with its reasons"
  - "A follow-up change covers building, signing and updating it"
priority: "medium"
tags:
  - "desktop"
  - "windows"
  - "security"
---
