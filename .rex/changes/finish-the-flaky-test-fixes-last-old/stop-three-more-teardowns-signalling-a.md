---
id: "c31aa55e-036d-455d-a2b2-96b5cfeae57b"
type: "task"
title: "Stop three more teardowns signalling a recorded PID, and split the changeset"
slug: "stop-three-more-teardowns-signalling-a"
shortTitle: "Fix three old-ID kills and the changeset"
summary: "Three more tests can stop the wrong program while tidying up, and the release note for this work is in a form the release check rejects. Fixing both lets the work pass its checks and removes a cause of random failures."
description: "Found while checking 503085cf-db60-4012-a0d7-34023f1c00ee (commit c8105a9ac) and e7831c97-cf8f-4180-8803-166ab410978f (commit 0204551e9). That first task said to leave these files alone; reading them showed they do signal a PID recorded earlier, and Windows reuses a freed PID within seconds (see d1c451fb7).\n\n1. tests/e2e/cli-start-auth-token.test.js, afterAll: the last test runs `ndx start stop`, then afterAll signals the PID in hub.pid whenever signal 0 answers. Use stopSuiteHub from tests/e2e/hub-teardown.js, as cli-start-hub does.\n\n2. packages/web/tests/integration/hub-adopted-pid-guard.test.ts, serveBeacon cleanup: SIGKILLs every stand-in PID the beacon recorded that still answers, including stand-ins the hub already stopped during the test. These stand-ins are the test's own scripts (serveScript), so have them exit on a stop file, or confirm identity before signalling. Keep the order the comments explain: the process is gone before its cwd is removed. The product's own signalling is what this file tests; do not change what it asserts.\n\n3. tests/e2e/cli-ci-child-cleanup.test.js, afterEach step 2: a recorded PID that answers signal 0 is waited on for 40 s, reported as a survivor and SIGKILLed. On Windows that can be a parallel test's process: a false survivor and a wrong kill. The doubles are the test's own scripts, so let them, hang mode included, exit on a stop file (tests/helpers/stop-file.js has exitOnStopFile and stopHelpers), and decide who survived from the double itself rather than from signal 0. A child that `ndx ci` failed to clean up must still fail the suite by name, exactly as now: look for survivors before writing the stop file, so it cannot hide the orphan this suite exists to catch. Prove that with one deliberate orphan, not committed, and say so in the commit message. Do not signal the recorded PID.\n\nLeave tests/e2e/cli-start.test.js and cli-web.test.js: the PID is read immediately before `ndx stop` runs, and only a failed stop reaches the signal.\n\n4. .changeset/tests-retry-temp-dir-removal.md names @n-dx/desktop beside published packages. `pnpm changeset status` fails: \"Mixed changesets that contain both ignored and not ignored packages are not allowed\". Remove @n-dx/desktop from it and give desktop its own changeset file, as .changeset/desktop-test-coverage.md does. Run `pnpm changeset status --since=feat/one-required-ci-check` and require exit 0.\n\nTests and changesets only; no source under packages/*/src changes."
acceptanceCriteria:
  - "cli-start-auth-token, hub-adopted-pid-guard and cli-ci-child-cleanup never signal a PID from a record without first establishing that it is still the process they started"
  - "cli-ci-child-cleanup still fails, naming the process, when ndx ci leaves a child running"
  - "pnpm changeset status exits 0"
  - "The commit message says how the deliberate orphan was caught"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
