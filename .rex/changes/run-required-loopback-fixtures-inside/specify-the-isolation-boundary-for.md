---
id: "3da7b2db-7d27-40ab-bd11-ccc33fad680e"
type: "task"
title: "Specify the isolation boundary for required local validation services"
slug: "specify-the-isolation-boundary-for"
shortTitle: "Define the local service boundary"
summary: "Identify which checks need a temporary service and what keeps those services private."
description: "Inventory affected root and package suites including the web stop, hub and MCP bridge fixtures. Reproduce a required denied listener through the real gate. Compare per-run network isolation and fixture-specific transports on Seatbelt and bubblewrap. Document which assertions require real TCP."
acceptanceCriteria:
  - "Record baseline outcomes, the existing bind-aware exclusions and the minimum lifecycle for IPv4 and supported IPv6 fixtures, including startup, client access, termination and timeout."
  - "Define permitted peer identity and test denials for pre-existing local services, concurrent runs, wildcard listeners, external destinations and DNS. Repository content cannot widen the boundary."
  - "Select a design per backend with a documented unsupported outcome if isolation cannot be established. Do not grant generic localhost access or replace network-specific assertions with mocks."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
  - "loopback"
source: "ndx-capture"
---
