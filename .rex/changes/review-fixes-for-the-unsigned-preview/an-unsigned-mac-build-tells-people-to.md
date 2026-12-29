---
id: "2268f119-e823-4833-ac25-cc5c209fce26"
type: "task"
title: "An unsigned Mac build tells people to let runs finish before they replace the app"
slug: "an-unsigned-mac-build-tells-people-to"
shortTitle: "Unsigned update message: finish runs first"
summary: "When a new preview is out, the app now tells people to let running work finish, replace the app and reopen it straight away, instead of promising everything keeps running."
description: "Review of #1222 (ryrykeith, 2026-12-17 04:12Z): inline comment 4957147913 on packages/desktop/src/main/updater.ts (~line 511, `#offerInBrowser`, the `mac` branch).\n\nThe unsigned Mac message says: \"…quit n-dx Desktop, then replace it in Applications. Your settings are kept. The hub and any runs keep going.\" That last promise is wrong for the sealed app. Replacing the bundle deletes the old `Contents/Resources/ndx-runtime/<version>-<hash>/`. The hub that bundle started keeps running, but its `selfBin` is that runtime's path (`process.argv[1]`, resolved once in packages/web/src/hub/hub.ts `resolveSelfBin`; `repairSelfBin` only re-resolves an empty value). So until the app is reopened and restarts the hub, a project server the hub starts (packages/web/src/hub/children.ts) fails.\n\nFix the Mac wording only: tell people to let running work finish first, then quit, replace n-dx Desktop in Applications, and reopen it promptly (reopening restarts the hub from the new version). Keep \"Your settings are kept.\" Do not promise that runs continue across the replacement. The browser path still takes no hold and stops no hub. Leave the Windows message as it is (Windows runs a per-user copy, not the sealed bundle).\n\nUpdate packages/desktop/tests/unit/updater.test.ts to assert the new Mac text. Check packages/desktop/README.md and RELEASING.md for the same promise about unsigned Mac builds and match it. No changeset: the existing desktop changeset covers this unreleased behaviour.\n"
acceptanceCriteria:
  - "The unsigned Mac update message no longer says the hub and runs keep going; it says to let runs finish, replace the app, and reopen it promptly"
  - "The unsigned path still takes no hold and stops no hub; the Windows message is unchanged"
  - "packages/desktop/tests/unit/updater.test.ts asserts the new wording; pnpm --filter @n-dx/desktop typecheck and test pass"
  - "Any doc that repeats the old promise for unsigned Mac builds (packages/desktop/README.md, RELEASING.md) says the same as the message"
priority: "high"
run: {"tier":"standard","models":{"claude":"sonnet"}}
---
