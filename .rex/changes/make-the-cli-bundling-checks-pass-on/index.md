---
id: "69735d46-d171-4de8-b28b-4cbdc06696c0"
type: "change"
title: "Make the CLI bundling checks pass on Windows"
slug: "make-the-cli-bundling-checks-pass-on"
summary: "Four checks on the new release step fail on Windows, which blocks the faster commands from shipping. This fixes them without dropping or loosening any check."
intent: "CI run 53201753440 on PR 1277 (head 673c0a01d) failed four tests in `tests/integration/bundle-clis.test.js` in the job \"Tests (Windows, root+llm-client)\". Every other test job passed. The fix lands on the same branch, before that PR merges.\n\nThree causes are in the tests, which were written and run on macOS only: a multi-line script and a multi-line commit message passed on a command line, and a search for `\\n` in a file Windows checks out with CRLF. The fourth is in `scripts/bundle-clis.mjs`, whose error text keeps a carriage return."
acceptanceCriteria:
  - "The four failing tests pass on Windows, with none skipped, removed or loosened"
  - "Every test in the file still passes on macOS"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"1af4dd68-c7b2-4963-acb0-af0008a6c6b5"}
tags:
  - "windows"
  - "review-fix"
source: "ndx-capture"
---
