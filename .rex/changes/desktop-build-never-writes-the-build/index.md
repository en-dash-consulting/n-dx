---
id: "99412e2c-e14e-4fb8-9e38-ce4f77b93142"
type: "change"
title: "Desktop build never writes the build stamp, so the stale-dist gate refuses every desktop change"
slug: "desktop-build-never-writes-the-build"
shortTitle: "Desktop build writes the build stamp like other packages"
summary: "Every change to the desktop app's source is refused by the automated test gate, even right after a fresh build, because the desktop build never records which source it was built from. This makes it record that, like every other package, and keeps the record out of the shipped app."
intent: "`packages/desktop/package.json` builds with `tsc && node scripts/copy-assets.mjs` and never runs `scripts/write-build-stamp.mjs`. `scripts/lib/stale-dist.mjs` (`staleChangedPackages` / `isBuildCurrent`) needs `dist/.build-stamp.json`, so it always judges desktop stale. `node scripts/run-all-tests.mjs affected <base>` on any diff that touches `packages/desktop/src` exits 1 with \"Still stale after the build above. test-gate: stale-dist=desktop\" and runs no test; hench's test gate fails the same way. Reproduced on 83abd34fa. The mac/win packagers copy `dist/` through `includeDistFile` in `packages/desktop/scripts/package-mac-model.mjs`, so a stamp would ship in the app unless filtered out there, and `forbiddenAppEntries` should flag it. Desktop is private (never published), so no changeset. Note: the stamp hash (packages/core/build-identity.mjs SOURCE_EXTENSIONS) covers only ts/js-type sources, not desktop's renderer html/css; that is the same for web and is out of scope here."
acceptanceCriteria:
  - "`pnpm --filter @n-dx/desktop build` writes `packages/desktop/dist/.build-stamp.json` as its last step, after copy-assets"
  - "After a desktop build, `run-all-tests.mjs affected` on a commit that changes `packages/desktop/src` gets past the stale-dist check"
  - "Desktop's `files` excludes `!dist/.build-stamp.json`, like every other stamped package"
  - "`includeDistFile` leaves the stamp out of the packaged app, `forbiddenAppEntries` flags it, and desktop's unit tests cover both"
  - "`tests/e2e/build-stamp-unpublished.test.js` fails when a package that builds from `src/` into `dist/` does not end its build with the stamp step"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
tags:
  - "bug"
  - "desktop"
  - "test-gate"
source: "ndx-capture"
---
