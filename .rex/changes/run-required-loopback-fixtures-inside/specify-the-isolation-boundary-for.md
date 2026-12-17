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
  - "Select a design per backend, starting from the default loopback tool network (change 5d2f01d8), with a documented unsupported outcome where Seatbelt cannot narrow it. Do not replace network-specific assertions with mocks."
  - "Keep one list of every test that still needs a real socket, each with its reason and owned by this change: the root unit listens rows (hub-faults, web-port-occupant, web-stop-permission), the root e2e and integration listeners (cli-start and its hub, auth and two-project variants, cli-web, mcp-transport and mcp-transport-hub, cli-mcp-shim, mcp-shim-bridge, hub-port-identification), sourcevision cli-serve, graview-face serve, the real-socket rows from the web sort task and llm-client's real-socket integration test. Every listens row left in tests/unit-tier-register.md has a matching entry, and the list is updated as the mock tasks land."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
  - "loopback"
source: "ndx-capture"
---
