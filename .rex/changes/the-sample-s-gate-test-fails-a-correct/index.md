---
id: "459748c6-8f1b-4748-acfa-eb8117ae0e23"
type: "change"
title: "The sample's gate test fails a correct dark-mode implementation"
slug: "the-sample-s-gate-test-fails-a-correct"
shortTitle: "Sample gate test rejects correct dark mode"
summary: "The check that guards the demo sample rejects a correct answer to the sample's own dark-mode task, so an unattended run on that task would do the work and then fail."
intent: "Failure: install the sample, write a typical dark-mode app.js (a #dark-mode-toggle click handler plus window.matchMedia('(prefers-color-scheme: dark)')), run `node --test sample-app/app.test.mjs`: TypeError: window.matchMedia is not a function; without matchMedia it fails next on the null toggle. Evidence: packages/core/sample-app.js TEST_CONTENT — the stand-in DOM returns null for every id/selector but the counter's two and has no matchMedia. Reachable: dashboard Start or `ndx work --auto` on \"Add Dark Mode\", the sample's second task; the gate fails and the task resets to pending, the failure the sample test command was added to prevent. Not covered: tests/e2e/cli-install-sample.test.js only runs the test against the sample as installed, and would pass with an empty test file. Verdict: must-fix, introduced by this branch. Options: (A, recommended) make the stand-in permissive — any lookup returns a working stand-in element, matchMedia and localStorage behave — and keep the counter assertion; (B) `node --check` only: never false-fails, checks little; (C) with A, tell the agent in the sample tasks that this test is the gate."
acceptanceCriteria:
  - "The sample's test passes against an app.js that wires a dark-mode toggle in app.js and reads window.matchMedia and localStorage"
  - "The sample's test still fails when app.js cannot load or no longer wires the increment button"
  - "tests/e2e/cli-install-sample.test.js runs the sample's test against a dark-mode app.js (must pass) and a broken app.js (must fail)"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
discoveredFrom: {"item":"69558c16-bc00-4e21-8bc5-5ecc7e802e98"}
tags:
  - "ndx-adversarial-review"
  - "severity:high"
  - "demo-walkthrough"
  - "bug"
source: "ndx-adversarial-review"
---
