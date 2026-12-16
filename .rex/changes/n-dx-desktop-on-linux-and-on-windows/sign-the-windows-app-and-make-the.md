---
id: "9f243b46-5c53-415d-9bdc-0d51271b2f39"
type: "task"
title: "Sign the Windows app and make the first signed Windows build"
slug: "sign-the-windows-app-and-make-the"
shortTitle: "First signed Windows build"
summary: "Gets a code-signing certificate so Windows trusts the download, then releases with it."
description: "Choose how the key is held: since June 2023 a public code-signing certificate's key must live on a hardware token or cloud HSM, so a new one normally cannot be exported as the .pfx the workflow's import step expects. A cloud HSM whose tool registers the certificate in the Windows store (DigiCert KeyLocker, SSL.com eSigner) works with package-win.mjs as written; replace the import step with its setup. Azure Artifact Signing needs package-win.mjs changed to its signtool plug-in. Add the secrets to desktop-release, run the workflow, and try the zip on a Windows PC that has never had n-dx: signature details, SmartScreen, first run. Decide then whether an installer (and in-place updates) is worth its dependency."
acceptanceCriteria:
  - "The release workflow publishes Authenticode-signed, timestamped Windows zips"
  - "A clean Windows PC runs the downloaded app and starts a hub with nothing else installed"
  - "The installer decision is recorded"
priority: "medium"
tags:
  - "desktop"
  - "windows"
  - "release"
blockedBy:
  - "942e0530-f2e9-416e-9006-68cb9d2b8ae2"
---
