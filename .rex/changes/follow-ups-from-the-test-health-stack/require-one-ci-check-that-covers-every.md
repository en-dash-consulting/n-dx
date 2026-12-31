---
id: "c19523f3-8ee0-4501-b15d-1fdce5897526"
type: "task"
title: "Require one CI check that covers every test group"
slug: "require-one-ci-check-that-covers-every"
description: "Thread: https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435201. main's ruleset names each Tests (<os>, <group>) check, so a new group does not block merges until someone edits the ruleset by hand. Add a job that needs the whole test matrix and fails unless every leg succeeded, then require that one check. A skipped required job counts as passed on GitHub, so the job must run with always() and check the results itself."
acceptanceCriteria:
  - "The job fails when any test group fails, is cancelled or is skipped on a labelled run"
  - "On a pull request without the ci:run label, the check never reports success"
  - "tests/e2e has a test that fails when a test job is missing from its needs"
  - "The ruleset change is written down in TESTING.md for the maintainer to make"
priority: "high"
tags:
  - "trust-in-ci"
source: "review of #1207"
---
