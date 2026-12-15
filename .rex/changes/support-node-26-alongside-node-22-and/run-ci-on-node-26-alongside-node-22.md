---
id: "3cceb7d7-53b2-4d97-ba4f-74ab53723f5f"
type: "task"
title: "Run CI on Node 26 alongside Node 22 and document a pnpm setup that works without Corepack"
slug: "run-ci-on-node-26-alongside-node-22"
summary: "Tests n-dx on the current Node release as well as the oldest one it supports, and fixes the contributor setup steps that stop working on newer Node."
description: "CI pins node-version 22 in ci.yml, release.yml and docs.yml. A local run on Node 26.14 passed build, typecheck and the full suite apart from environmental failures. Node 25 and later do not bundle Corepack, so CONTRIBUTING.md's 'corepack enable' fails there. Keep Node 22 as the floor: engines stays >=22, .nvmrc and the release and docs builds stay on 22."
acceptanceCriteria:
  - "ci.yml builds and runs the test suites on Node 26 as well as Node 22, without doubling the Windows and macOS jobs unless needed"
  - "engines (>=22), .nvmrc, release.yml and docs.yml stay on Node 22"
  - "CONTRIBUTING.md and any other contributor setup docs give a pnpm install step that works on Node 22 and on Node 26"
  - "A patch changeset covers any published package whose files change"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "da21c645-9f65-4347-8c00-408d9979d99c"
---
