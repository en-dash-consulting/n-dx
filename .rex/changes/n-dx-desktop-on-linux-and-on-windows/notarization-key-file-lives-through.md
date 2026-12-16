---
id: "87db9dae-4ec5-46bd-874a-550696934c3b"
type: "task"
title: "The App Store Connect key file lives through packaging in the Mac release job"
slug: "notarization-key-file-lives-through"
shortTitle: "Notary key only during notarization"
summary: "The notarization key is written to disk when the certificate is imported and stays there while the app is packaged."
description: "Found by the security review of PR #1202 (verdict: should-fix; predates it). desktop-release.yml's mac job decodes APPLE_API_KEY_P8_BASE64 to $RUNNER_TEMP/notary-key.p8 in the import step; it is a plain, exportable file, readable by everything the packaging step runs (package-mac.mjs and its dependencies such as @electron/get), and is deleted only by the cleanup step at the end. Fix: write it at the start of the Notarize step, delete it at that step's end (trap), and keep the cleanup step as a backstop."
acceptanceCriteria:
  - "The key file is written and deleted inside the Notarize step only"
  - "The import step no longer reads APPLE_API_KEY_P8_BASE64"
  - "A workflow test holds both"
priority: "medium"
tags:
  - "desktop"
  - "release"
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
