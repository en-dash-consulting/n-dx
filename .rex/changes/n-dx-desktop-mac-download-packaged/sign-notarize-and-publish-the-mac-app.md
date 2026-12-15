---
id: "8e7a20c8-8843-401a-af76-a40a8efc9051"
type: "task"
title: "Write the release workflow that signs, notarizes and publishes the Mac app"
slug: "sign-notarize-and-publish-the-mac-app"
shortTitle: "Mac app release workflow"
summary: "Prepares the controlled release step that signs the app with Apple and publishes it, ready to switch on once the Apple account details are added."
description: "Write everything that does not need Apple credentials. Adding them and making the first signed build is a separate task.\n\n- A separate `.github/workflows/desktop-release.yml` on a macOS runner, started by hand. Do not add it to `release.yml`: a signing problem must never hold up the npm release.\n- Credentials are read only from a protected GitHub environment named `desktop-release`. The job never runs for pull requests and refuses to start from any branch but `main`. Follow the existing workflow rules: `permissions: {}` at file level, actions pinned by SHA, untrusted values passed through `env:`.\n- A first step checks that every credential is present and fails with a message naming what is missing, before building anything.\n- Hardened runtime with the fewest entitlements that work, each with a comment saying why. Notarize and staple. Verify with `codesign --verify --deep --strict`, `spctl --assess` and `xcrun stapler validate`; any failure stops the job before publishing.\n- Publish to a draft GitHub release tagged `desktop-v<version>`, never marked \"Latest\", so `@n-dx/core` keeps that. Confirm from the code that the release verifier in `release.yml` ignores the tag.\n- Decide and document the desktop version scheme: `@n-dx/desktop` is private and outside the fixed version group.\n- `packages/desktop/RELEASING.md`: the one-time setup (membership, Developer ID Application certificate, App Store Connect API key, environment and reviewer), the exact secret names, and the release steps.\n\nSuggested model: Opus 5.5."
acceptanceCriteria:
  - "The workflow is valid, starts only by hand from main, and fails early naming each missing credential"
  - "A failed signing, notarization or verification step prevents publishing"
  - "Apple credentials are read only from the protected environment and never for a pull request"
  - "The npm release workflow and its release check are unaffected by desktop tags"
  - "RELEASING.md lists the one-time setup, the secret names and the release steps"
priority: "high"
tags:
  - "desktop"
  - "release"
  - "security"
blockedBy:
  - "99db54ed-0531-4e39-889a-aa76fe979101"
---
