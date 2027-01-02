---
id: "22f42ba0-4e18-404f-b493-29f7e40d0fbe"
type: "change"
title: "Make rex and hench commands start faster in released builds"
slug: "make-rex-and-hench-commands-start"
summary: "Short commands such as checking status or getting help will respond noticeably sooner, most of all in the Mac app and on large projects. Today every command spends time opening many small files before it does anything useful."
intent: "Two costs dominate short commands. `loadPrdModel` reads the PRD tree one file at a time, and each CLI loads its own modules and dependencies as separate files at every start.\n\nMeasured on 2026-12-30 (Apple M5, scratch prototypes, medians unless noted):\n- PRD load on this repository's tree (about 6,500 files): 724 ms one at a time, 198 ms in parallel, 518 ms with blocking reads. Same tree in all three.\n- `rex status`, best of 9: 712 ms today, 378 ms with parallel reads, 566 ms bundled, 313 ms with both. Same output.\n- Inside the packaged Mac app: `rex --help` 248 to 99 ms, `hench --help` 307 to 92 ms. The app's sealed loader checks every module it loads, and Node's compile cache is off there for security.\n- A bundle that leaves `@n-dx/*` packages out gains almost nothing (`hench --help` 217 to 218 ms), so the bundle has to include them.\n\nBecause a hench bundle contains a copy of rex and llm-client, bundling is a release step and never part of `pnpm build`: in a checkout, rebuilding only rex would otherwise leave hench running old rex code.\n\nOut of scope: bundling sourcevision or web, the core CLI, and any change to command behaviour or output."
acceptanceCriteria:
  - "rex status, rex --help and hench --help print the same output and exit codes as before, in a checkout, from the standalone executable and from the packed npm packages"
  - "Before and after timings for rex --help, hench --help and rex status are recorded for a checkout and for the standalone executable's runtime"
  - "pnpm build in a checkout still produces unbundled CLIs, so rebuilding one package is picked up by the others"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
  - "6e8679d3-2efa-4b4b-b6b6-d7b23f422a71"
priority: "medium"
tags:
  - "performance"
  - "cli"
  - "desktop"
source: "ndx-capture"
---
