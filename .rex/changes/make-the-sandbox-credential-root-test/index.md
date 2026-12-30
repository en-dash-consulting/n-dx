---
id: "cc05424b-4e86-47d9-8a54-6e1fe5b4d6bc"
type: "change"
title: "Make the sandbox credential-root test pass on Windows"
slug: "make-the-sandbox-credential-root-test"
shortTitle: "Windows sandbox test path"
summary: "The sandbox's tests pass on Windows again. Nothing changes for anyone running n-dx."
intent: "Windows CI failure on PR #1229 at d900a67b6: https://github.com/en-dash-consulting/n-dx/actions/runs/50409110225/job/155530758952"
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The llm-client suite passes with no test skipped or weakened"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
discoveredFrom: {"item":"983f1932-9542-4796-bbb7-b27b1dbfb7da"}
tags:
  - "ci"
source: "ci-failure"
---
