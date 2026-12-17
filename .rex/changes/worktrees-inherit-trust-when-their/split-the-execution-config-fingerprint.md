---
id: "57bec1e5-7e49-4eeb-b52e-be854c567981"
type: "task"
title: "Split the execution-config fingerprint into widening and steering parts"
slug: "split-the-execution-config-fingerprint"
summary: "Separate the settings that widen what agents can do, or where project data goes, from the ones that only steer a run, so routine planning changes stop breaking trust."
description: "The fingerprint from `collectRepoExecutionConfig` covers every PRD `run` block, so merging main flips a trusted checkout to changed. Compute two digests.\n\n- **Widening:** guard allowlists and blocked paths, `guard.env.allow`, permission mode, binaries, endpoints and API key variables, MCP servers, `.claude` hooks and settings allow entries, `.codex/config.toml`, gate test commands. Also run-block `permissionMode` and `provider`, and pair review with its reviewer vendor: pair review launches another vendor's CLI with its own credentials (`cli-loop.ts`, the review pass context), a new destination for project data.\n- **Steering:** tier, model pins within vendors already approved, review on or self, `skipTestGate`.\n\nTrust is decided on the widening digest; steering differences are reported on the run record. Operator minimums stay enforced: a saved `skipTestGate` cannot skip a gate the operator requires (`run-settings.ts` already only warns), and the same holds for required review. The run logs requested against effective values and tells an ignored request apart from an actual skip.\n\nEvery field the fingerprint covers is classified explicitly; a new field fails a test until it is.\n\nDelivery order: after the restricted gate task."
acceptanceCriteria:
  - "Adding or editing a PRD run block that only sets tier, model pins within approved vendors, review on or self, or skipTestGate leaves a trusted checkout trusted"
  - "A run block that sets permissionMode, provider, pair review or a reviewer vendor not yet approved counts as a widening change"
  - "A saved skipTestGate or review setting never lowers a minimum the operator configured; the run record shows requested and effective values and whether the request was ignored"
  - "The run record and ndx trust status list steering differences from the approved configuration, including how many items set skipTestGate"
  - "Every field the fingerprint covers is assigned to exactly one part, and a test fails on an unclassified field"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "61a6b73b-1ae7-4c0c-971a-fcc990d91d38"
---
