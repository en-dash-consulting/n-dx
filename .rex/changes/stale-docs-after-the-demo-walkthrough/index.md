---
id: "cf098c81-20cb-4170-a2b7-c240a31f1af9"
type: "change"
title: "Stale docs after the demo-walkthrough fixes: orphaned install-sample JSDoc and the template note on undeclared keys"
slug: "stale-docs-after-the-demo-walkthrough"
shortTitle: "Stale comments after the demo-walkthrough fixes"
summary: "Two code comments no longer describe the code beside them after the recent fixes, which would mislead the next person changing it."
intent: "Evidence: packages/core/sample-app.js — sampleTargetDir was inserted between handleInstallSample's JSDoc (@param rest, @param {SampleAppDeps} deps, the injection seam's named type) and the function, so that block documents nothing. packages/hench/src/cli/commands/template.ts:196-199 still says skipFullTestGate and planOnlyMaxRetries are undeclared fields a parse deletes; the schema declares them now. No runtime failure (core is not type-checked). Verdict: should-fix, low; trivial. Fix: move the helper above the JSDoc; reword the template comment."
acceptanceCriteria:
  - "handleInstallSample's JSDoc, with its SampleAppDeps parameter type, sits directly above handleInstallSample"
  - "template.ts no longer names skipFullTestGate or planOnlyMaxRetries as keys the schema does not declare"
touches:
  - "f69ce6c6-57f4-4fc6-8f06-beb5e538d8fc"
priority: "low"
discoveredFrom: {"item":"7abeb998-1964-47ee-b52e-4f4f2bef981e"}
tags:
  - "ndx-adversarial-review"
  - "severity:low"
  - "demo-walkthrough"
source: "ndx-adversarial-review"
---
