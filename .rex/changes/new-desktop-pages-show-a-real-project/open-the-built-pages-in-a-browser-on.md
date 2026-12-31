---
id: "429b2683-cbca-4dbd-973b-45f851b46e8f"
type: "task"
title: "Open the built pages in a browser on every change"
slug: "open-the-built-pages-in-a-browser-on"
summary: "An automated check opens the finished pages in a real browser, so a page that breaks is caught before it ships."
description: "`packages/app/scripts/browser-check.mjs`, modelled on `packages/graview-face/scripts/browser-check.mjs`: serve the built site over a small fake server with the fixture answer, open every page at 1360x900 and 930x700 in dark and light, and fail on a page error, a failed request, sideways scrolling, a second main or h1, an axe-core violation, or a control the keyboard cannot reach. Walk: open a request from Home, a build, a result, an act that is refused with a way on, and the server going away and coming back. Run it in ci.yml beside the `face-browser` job, only when packages/app or the contract changed, under the same label rules."
acceptanceCriteria:
  - "pnpm --filter @n-dx/app browser opens every page in both looks and sizes and fails on any of the listed problems"
  - "A deliberately broken page makes it fail, shown once in the run's notes"
  - "The CI job follows the repository's stack-aware and label rules and passes the workflow tests"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "c68a62c5-4673-4bb9-8699-0dca02180688"
  - "0ed33e36-dd85-47c2-b1ea-6e14ba3856ec"
  - "e710e894-8b1e-4f80-a0a8-0e76d2a8db93"
  - "02f425fb-8b6f-4b4d-9fa9-12b3b8f7a10c"
---
