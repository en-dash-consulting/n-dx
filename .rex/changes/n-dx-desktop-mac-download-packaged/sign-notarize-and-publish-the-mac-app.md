---
id: "8e7a20c8-8843-401a-af76-a40a8efc9051"
type: "task"
title: "Sign, notarize and publish the Mac app from a protected release workflow"
slug: "sign-notarize-and-publish-the-mac-app"
shortTitle: "Sign and release the Mac app"
summary: "Signs the app with Apple so Macs open it without a security warning, and publishes each version from a controlled release step."
description: "Needs from the owner first: Apple Developer Program membership, a Developer ID Application certificate, and an App Store Connect API key (preferred over an app-specific password for CI).\n\n- A separate `desktop-release.yml` on a macOS runner, started by hand. Do not add it to `release.yml`: a signing problem must never hold up the npm release.\n- Credentials live in a protected GitHub environment with a required reviewer. The job never runs for pull requests. Follow the existing workflow rules: `permissions: {}` at file level, actions pinned by SHA.\n- Hardened runtime with the fewest entitlements that work. Notarize and staple; verify with `codesign --verify --deep --strict` and `spctl --assess`, and fail the job when either fails.\n- Publish to a GitHub release with its own tag, such as `desktop-v<version>`, marked so it does not take \"Latest\" from `@n-dx/core`. Check that the release verifier in `release.yml` ignores that tag.\n- Decide and document the desktop version scheme: `@n-dx/desktop` is private and outside the fixed version group.\n\nSuggested model: Opus 5.5."
acceptanceCriteria:
  - "A downloaded build opens on a Mac that has never had n-dx with no security override"
  - "The workflow fails when signing, notarization or verification fails, and publishes nothing"
  - "Apple credentials are reachable only from the protected environment, never from a pull request"
  - "The npm release workflow and its release check behave as before"
priority: "high"
tags:
  - "desktop"
  - "release"
  - "security"
blockedBy:
  - "99db54ed-0531-4e39-889a-aa76fe979101"
---
