---
id: "ac621715-1e9f-4e4e-a743-2584b724c870"
type: "task"
title: "Keep the CLI bundling script out of the checkout and undo every package on failure"
slug: "keep-the-cli-bundling-script-out-of"
summary: "The release step that packs the command line tools can no longer change a developer's own copy by accident, and a failed attempt always leaves everything as it was."
description: "Two gaps in `scripts/bundle-clis.mjs`, found in review of PR 1277 and reproduced.\n\n**The checkout guard checks only the package folder.** `packageDir` resolves the package root, but the script writes to `dist` (the chunks) and `dist/cli` (the entry, by rename). With real folders at `node_modules/@n-dx/{rex,hench}` whose `dist` links into the checkout's `packages/<name>/dist`, `bundleClis` without `allowCheckout` was not refused. It replaced the checkout's CLI entries and created both `dist/bundle` folders. Check the real path of the package root, `dist` and `dist/cli` for every package before anything is written to any of them.\n\n**Rollback stops at the first package it cannot restore.** The install loop records a package before replacing its entry, and the catch block repeats the same write, so one failure there skips the rest. With a directory at hench's `dist/cli/index.js.bundle-tmp`, the write failed with `EISDIR`, rex stayed bundled, both `dist/bundle` folders remained, and a retry was refused as already bundled. Track which entries were actually replaced, remove partial chunk copies whether or not the entry was replaced, and attempt every package even when one restoration fails. Keep the original error as the reported one and attach any cleanup errors to it, for example as an `AggregateError` or in the message. Remove a leftover temporary file the script itself wrote, but never delete a path it did not create.\n\nChange only the script and `tests/integration/bundle-clis.test.js`. No changeset: the script is not published and the behaviour of the released packages does not change."
acceptanceCriteria:
  - "Without allowCheckout, bundling is refused when the package folder, its dist or its dist/cli resolves into the checkout's packages/, including through a directory link or junction"
  - "The check covers every package before any file is written, so a refusal for hench leaves rex untouched"
  - "Tests cover a linked dist and a linked dist/cli, use a stand-in checkout or confirm the real one is unchanged, and fail on the previous code"
  - "When hench's entry cannot be written, rex's entry is restored and no dist/bundle folder remains in either package"
  - "After that failure is cleared, running the script again succeeds"
  - "When restoring one package fails, the others are still restored, and the thrown error reports the original failure together with the cleanup failure"
  - "Bundling with --checkout and the build-exe path still work"
priority: "high"
tags:
  - "build"
  - "review-fix"
source: "ndx-capture"
---
