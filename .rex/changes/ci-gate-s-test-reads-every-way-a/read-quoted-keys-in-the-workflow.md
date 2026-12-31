---
id: "03e5b1a9-7964-4213-a430-26aa3e872509"
type: "task"
title: "Read quoted keys in the workflow parser and refuse keys it cannot read"
slug: "read-quoted-keys-in-the-workflow"
shortTitle: "Workflow parser: quoted keys read, unreadable keys refused"
summary: "Our tests read the CI files as text and skip a setting whose name is in quotes. They will read those, and stop with an error on any form they do not understand."
description: "tests/helpers/github-workflow.js. `readStepKey` and `jobScalar` match a key with `[\\w-]+:` and return nothing for any other line, so `\"continue-on-error\": true`, `'continue-on-error': true` and `continue-on-error : true` (a space before the colon is valid YAML) vanish. Reproduced for a step and for a job.\n\nDo:\n- One shared key reader for the job and step readers: a plain, single-quoted or double-quoted key, with optional spaces before the colon. `block()` finds `needs`, `steps`, `strategy` and `matrix` by a plain key too; give it the same reading.\n- A line at the job's key indent, or at a step's key indent (its first line after `- ` included), that is not a key the reader knows throws, naming the line. That covers a flow mapping step (`- { run: x, continue-on-error: true }`), an explicit `? key`, a merge key `<<:` and an alias. Lines inside block scalars and nested maps are not keys and must not throw.\n- parseJobs already returns every line, so let one function check all the job-level keys; ci-gate.test.js must go through it for each job CI Gate needs, so the job-level check cannot pass on an unread line. Keep the strictness in the helper, not repeated in each test.\n- Every workflow in .github/workflows must still parse: other tests use this helper (ci-grammar-steps, ci-audit-gate, ci-node-versions, ci-draft-pr-gate, desktop-preview-workflow). Do not weaken any of them.\n- A branch stacked above this one gives parseSteps an `indent` parameter (default 4) for composite actions. Write the new code so key indents come from one place, to keep that merge simple.\n\nTests:\n- tests/unit/github-workflow.test.js: quoted and spaced keys at job and step level, as a step's first key too; each unreadable form throws at both levels; a block scalar that contains such text does not.\n- tests/e2e/ci-gate.test.js: the real ci.yml with a quoted `continue-on-error` planted on the step that runs the tests is reported, and planted on the `test` job is reported.\n\nNo changeset: only tests change."
acceptanceCriteria:
  - "A quoted continue-on-error on the step that runs the tests in ci.yml is reported by the gate's step check"
  - "A quoted continue-on-error on the test job is reported by the gate's job check"
  - "A job or step key the parser cannot read throws and names the line, at both levels"
  - "Text inside a block scalar is never read as a key"
  - "Every workflow in the repository still parses and the other tests that use the parser pass"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
