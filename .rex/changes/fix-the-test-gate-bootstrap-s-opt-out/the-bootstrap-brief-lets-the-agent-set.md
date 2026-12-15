---
id: "20677d23-499c-4868-bc89-8eda91505d51"
type: "task"
title: "The bootstrap brief lets the agent set up a test entry point the gate cannot auto-detect, so the next run fails as `no-test-command`"
slug: "the-bootstrap-brief-lets-the-agent-set"
summary: "On projects in languages the test check doesn't recognise (Java, .NET, Ruby), the first run can set up tests the check still can't find, and every later run then fails and wrongly suggests setting up tests that already exist."
description: "**Verdict: should-fix (severity medium).** Found by /ndx-adversarial-review of feat/test-gate-bootstrap.\n\n**Failure scenario.** A Gradle, Maven, .NET or Ruby project with no package.json, Makefile `validate`, Cargo.toml, go.mod, pyproject/requirements or PHPUnit config. The bootstrap brief says to expose the suite as \"the project's usual entry point\", so the agent sets up `./gradlew test` (or `dotnet test`, `bundle exec rspec`). The run completes, which ends bootstrapping. Every later autonomous run then fails with `no-test-command`, and its diagnosis recommends adding a PRD item to set up a test suite that already exists. On such a project that already has tests, the brief's \"This project has no test command yet\" is also false, and the agent may build a second suite.\n\n**Evidence.** `packages/hench/src/agent/planning/test-gate-bootstrap.ts:26-33` (the brief); `packages/hench/src/tools/test-command-resolver.ts` `autoDetectTestCommand` detects only Makefile `validate`, package.json `test:all`/`test`, Swift, Cargo, Go, PHPUnit and pytest. A `fullTestCommand` written to `.hench/config.json` or `.n-dx.json` during the run would be reverted by the config backstop, so the agent cannot fix detection that way either.\n\n**Reachability.** `ndx work --auto` on any project outside the detected ecosystems.\n\n**Solutions.**\n- (recommended) Make the brief name the entry points the gate detects, and for any other stack tell the agent to add a Makefile `validate` target that runs its tests. Build that list from the same source `autoDetectTestCommand` uses so the two cannot drift. Small text change plus a test.\n- (alternative) Add Gradle/Maven/.NET/Ruby detection to `autoDetectTestCommand`. Wider change to auto-detection for every project; more risk."
acceptanceCriteria:
  - "The bootstrap brief names only test entry points that `autoDetectTestCommand` detects, and tells the agent to add a Makefile `validate` target for any other stack."
  - "A unit test asserts that every entry point named in the brief is one `autoDetectTestCommand` returns a command for (e.g. by building a fixture per named entry point), so the brief and detection cannot drift; it fails on the current brief's open-ended \"project's usual entry point\"."
  - "The brief no longer asserts the project has no tests when it may merely have an undetected test command."
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
  - "hench"
  - "test-gate"
source: "ndx-adversarial-review"
---
