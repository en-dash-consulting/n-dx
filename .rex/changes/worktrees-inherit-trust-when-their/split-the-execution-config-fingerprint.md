---
id: "57bec1e5-7e49-4eeb-b52e-be854c567981"
type: "task"
title: "Split the execution-config fingerprint into widening and steering parts"
slug: "split-the-execution-config-fingerprint"
summary: "Separate the settings that widen what agents can do from the ones that only steer a run, so routine planning changes stop breaking trust."
description: "The fingerprint from `collectRepoExecutionConfig` covers every PRD `run` block, so merging main flips a trusted checkout to changed. Compute two digests. Widening: guard allowlists and blocked paths, guard.env.allow, permission mode, binaries, endpoints and API key variables, MCP servers, `.claude` hooks and settings allow entries, `.codex/config.toml`, gate test commands. Steering: run-block tier, model pins, review settings, skipTestGate. Trust is decided on the widening digest; steering differences are reported on the run record, with a count of items that set skipTestGate. A run-block field that can widen (permissionMode, provider) stays on the widening side."
acceptanceCriteria:
  - "Adding or editing a PRD run block that only sets tier, model pins, review settings or skipTestGate leaves a trusted checkout trusted"
  - "A run block that sets permissionMode or provider counts as a widening change"
  - "The run record and ndx trust status list steering differences from the approved configuration, including how many items set skipTestGate"
  - "Every field the current fingerprint covers is assigned to exactly one of the two parts, enforced by a test"
priority: "high"
source: "ndx-capture"
---
