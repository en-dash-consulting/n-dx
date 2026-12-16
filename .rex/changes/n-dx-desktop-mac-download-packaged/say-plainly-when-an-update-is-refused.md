---
id: "f54c9d20-8ac5-49a9-963f-4e29ac05e7f2"
type: "task"
title: "Say plainly when an update is refused because its signature does not match"
slug: "say-plainly-when-an-update-is-refused"
shortTitle: "Say Plainly When Update Refused For Signature Mismatch"
summary: "If an update was not signed by the same developer, the app should say the update was rejected, and not suggest downloading it another way."
description: "Found by offering the packaged app an update with a different valid signature. macOS refused it (\"code failed to satisfy specified code requirement(s)\"), and the app answered \"This copy cannot install updates … Download version 9.9.9 from https://docs.n-dx.dev instead\".\n\nIn `packages/desktop/src/main/updater.ts`, `#downloadFailed` sends every signature error to `#unsigned`. Split the two cases:\n- This copy is not release-signed: keep the present message.\n- This copy is release-signed: the update failed the signature check. Say \"The update was not installed\", that its signature does not match this app's developer, that nothing was changed, and to report it at the repository's issues page. Do not offer a download link.\n\nCover both in `tests/unit/updater.test.ts`, using that real Squirrel error text. Runs use --skip-test-gate."
acceptanceCriteria:
  - "On a release-signed copy, a signature mismatch says the update was rejected and offers no download"
  - "On an unsigned copy the present message stays"
  - "Unit tests cover both with the real error text"
priority: "high"
tags:
  - "desktop"
  - "security"
---
