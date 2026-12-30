---
id: "8395d344-9ba5-4319-8d47-cccd0f55d1b4"
type: "change"
title: "Sourcevision flows map: entry points, the paths between them, and which end-to-end tests exercise each journey"
slug: "sourcevision-flows-map-entry-points"
shortTitle: "Sourcevision flows and journey map"
summary: "Sourcevision maps how a user moves through an application: the commands, pages and API routes they can start from and how those connect. It then shows which of those journeys have an end-to-end test and which do not, so new e2e tests go where they are missing."
intent: "Adds a behavioural evidence layer to sourcevision for constructing e2e tests.\n\nWhat exists today: client routes for React Router v7 and Remix only; server routes for Express, Hono, Koa, Go frameworks and pack-supplied routes; a component catalog with no props, handlers, forms or navigation links; pack `entryPoints` facts that feed only classification. There is no CLI-command-to-handler map, no navigation edge between routes, and no journey or user-flow concept anywhere in rex, sourcevision or hench.\n\nDesign:\n- A new `.sourcevision/flows.json`: entry points (CLI commands with their handlers, server routes, client routes), edges between them (links and programmatic navigation, form actions, fetch calls matched to server routes using the consumer half already in outbound.json), and journeys as paths through those edges.\n- For each entry point and journey, the e2e tests that exercise it. Static first (test source names the command or route); observed evidence from a traced run is merged in when available, with the evidence grade recorded. The December 2026 review used an argv tracer preloaded into spawned CLIs to do this for n-dx: 1,300 invocations, 290 distinct command-and-flag combinations, 17 commands with no root e2e test.\n- Findings in zones.json: entry point with no e2e test; journey with no e2e test; the same command-and-flag combination exercised by three or more e2e files.\n- An MCP tool returns entry points and journeys with their covering tests.\n\nDecision already taken with the user: journeys live in sourcevision only. There is no new PRD schema concept; a journey links to a capability through the e2e specs that a requirement's validation command names.\n\nArchitecture rules that apply: a CLI command map for other languages comes from language packs through the pack contract; rex consumes flows only through files."
acceptanceCriteria:
  - "`sourcevision analyze --fast` writes `.sourcevision/flows.json` listing entry points of each kind the project has: CLI commands with handler files, server routes, and client routes"
  - "For a web project with supported client and server routes, flows.json holds edges for links, form actions and fetch calls matched to server routes"
  - "For this repository, flows.json lists every command in the help registry with its handler"
  - "Each entry point lists the e2e test files that exercise it, with the evidence grade (static or observed)"
  - "A documented traced run of an e2e suite merges observed command and route invocations into flows.json"
  - "An entry point with no e2e test produces a finding in zones.json, and `rex recommend` turns it into a task naming that entry point"
  - "A command-and-flag combination exercised by three or more e2e files produces one finding naming the files"
  - "An MCP tool returns entry points and journeys with their covering tests"
  - "No new node type or field is added to the PRD schema by this change"
amends: [{"target":"cbc664ff-19bb-47c7-a2e4-c0c6a80c7a32","delta":"added","summary":"Sourcevision flows map: entry points, the paths between them, and which end-to-end tests exercise each journey","criteria":{"add":[{"id":"c1","text":"Analyze writes a flows map of entry points and the edges between them."},{"id":"c2","text":"Each entry point and journey lists the end-to-end tests that exercise it, with whether that is static or observed evidence."},{"id":"c3","text":"An entry point or journey with no end-to-end test is reported as a finding that rex recommend can turn into a task."},{"id":"c4","text":"Journeys are held by sourcevision and add no concept to the PRD schema."}]},"proposed":"Sourcevision maps an application's entry points (commands, pages and API routes), the paths between them, and which end-to-end tests exercise each, and reports entry points and journeys with no end-to-end test.","under":"ebe4c082-7e93-44ee-a286-cf01c05dd907","title":"Flows map: entry points, journeys and their end-to-end tests","type":"capability"}]
priority: "medium"
tags:
  - "testing"
  - "sourcevision"
  - "e2e"
  - "test-evidence"
source: "ndx-capture"
blockedBy:
  - "ecc868bc-3613-4769-ab19-d5cc360260ec"
---
