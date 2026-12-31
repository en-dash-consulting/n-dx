---
id: "03683c0c-eccc-4e11-8c71-4010483c75dd"
type: "task"
title: "Ship the bundled rex and hench CLIs in the npm packages"
slug: "ship-the-bundled-rex-and-hench-clis-in"
shortTitle: "Ship bundled rex and hench CLIs in npm"
summary: "People who install the command line tool from npm will get the same faster start as the Mac app."
description: "Run the bundling script from the previous task (`scripts/bundle-clis.mjs`) on the packages the release workflow publishes. In `.github/workflows/release.yml`, add a step after the build and before the Changesets action, so `@n-dx/rex` and `@n-dx/hench` are published with bundled entries.\n\n- An npm lifecycle hook such as `prepack` will not run: `.npmrc` sets `ignore-scripts=true`. Use an explicit workflow step.\n- The script refuses a directory that resolves into the checkout's `packages/`. The release runner's checkout is discarded afterwards, so it needs a way in: require an explicit option for that, so nobody bundles a working checkout by accident.\n- The version script runs `packages/rex/dist/cli/index.js release stamp` in the same job, so the bundled rex has to handle that command.\n- Each package's `files` list has to ship `dist/bundle/` and still leave out source maps.\n- In `tests/integration/bundle-clis.test.js`, the \"refusals and failures\" tests assign each temporary directory to one shared variable, so `afterAll` removes only the last and leaves the others behind. Remove every directory the tests create.\n\nPublishing itself cannot be tried before a release. Pack the packages with the bundles, install them into a temporary directory and run them there. Add a patch changeset for `@n-dx/rex` and `@n-dx/hench`."
acceptanceCriteria:
  - "The release workflow bundles rex and hench after the build and before publishing, and stops the release if bundling fails"
  - "A test packs both packages with bundles, installs or extracts them into a temporary directory, and runs rex --help, rex status and hench --help from there"
  - "The packed packages contain dist/bundle and no source maps, and importing @n-dx/rex and @n-dx/hench as libraries still works"
  - "Bundling packages in a checkout needs an explicit option, and pnpm build never does it"
  - "rex release stamp gives the same result from the bundle as from the unbundled CLI"
priority: "medium"
tags:
  - "performance"
  - "release"
  - "npm"
source: "ndx-capture"
blockedBy:
  - "19f9a254-3347-4432-8b98-cdaa56537c84"
---
