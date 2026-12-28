---
id: "09804878-cfbb-4504-9475-5a218b9ed5c4"
type: "change"
title: "App walker (experimental): an agent that drives a running app along mapped journeys and proposes end-to-end tests"
slug: "app-walker-experimental-an-agent-that"
shortTitle: "Experimental app walker that proposes e2e tests"
summary: "An opt-in command starts the application and lets an agent use it the way a person would, following the journeys sourcevision mapped. What it observes fills in the journey map, and the end-to-end tests it drafts are proposed as tasks for review, never committed on its own."
intent: "An experimental, opt-in command that explores a running application to construct e2e tests. It is never part of an ordinary task run.\n\nWhat exists today: hench agents have no browser tool; the only agent MCP servers are rex and sourcevision, passed with a strict MCP config. Every secondary hench session (orientation, reviewer, fix rounds) is another `spawnWithAdapter` call with its own envelope and permission mode, and the review pass context is the template to copy. The web package has Playwright suites with a fixture-project helper that starts the dashboard on a free port, but they do not run in CI.\n\nDesign:\n- Shape: `ndx walk` in the orchestration tier spawns hench (spawn only, no library import). Hench starts the app from a project-configured start command with a readiness check, spawns a walker session, and stops the app afterwards.\n- CLI walker first: the agent drives the project's CLI in a temp fixture project inside the hermetic harness, following command entry points and journeys from flows.json. n-dx dogfoods it on itself.\n- Browser walker second: a browser MCP server is added to the agent MCP config and its tools to the allow list, for the walker session only.\n- Output: observed invocations and routes merged into flows.json as observed evidence; candidate e2e specs written to a scratch location and proposed to rex as tasks with the spec attached. Nothing is committed to the project's test tree by the walker.\n- Limits: a spawn budget and a token budget per walk, a run record like any hench run, and network refused unless the project config allows it.\n\nDecisions already taken with the user: CLI walker first, browser walker second. Ships as an experimental surface, outside the public-surface freeze until promoted.\n\nRisks to manage: non-determinism (two walks differ), cost, and a walker mutating real state. The walker runs only against a fixture or an app the user starts for it, never against the user's real project data."
acceptanceCriteria:
  - "`ndx walk` is listed as experimental in help and in the public-surface document, and does nothing unless invoked explicitly"
  - "The CLI walker runs a project's CLI only inside a temp fixture project under the hermetic harness, and a test shows it cannot write to the invoking project's tree outside the scratch location"
  - "A walk of this repository's CLI records the commands and flags it exercised into flows.json as observed evidence"
  - "A walk produces at least one candidate e2e spec for an entry point that has no e2e test, written to a scratch location and proposed as a rex task that names the entry point"
  - "No file under the project's test directories is created or changed by a walk"
  - "A walk writes a hench run record with its token spend and spawn count, and stops when either budget is reached"
  - "The browser walker starts the app from a configured start command, waits for readiness, drives it through a browser tool granted only to the walker session, and stops the app when the walk ends or fails"
  - "Network access during a walk is refused unless the project config allows it"
  - "`packages/core` reaches the walker by spawning a CLI and imports no library code for it, and the architecture policy tests pass"
amends: [{"target":"7ac99f91-7922-4a0c-8b7a-3df9fc508bc6","delta":"added","summary":"App walker (experimental): an agent that drives a running app along mapped journeys and proposes end-to-end tests","criteria":{"add":[{"id":"c1","text":"A walk runs only when invoked and only against a fixture or an app started for it."},{"id":"c2","text":"A walk changes no file in the project's test directories; drafted tests are proposed as tasks."},{"id":"c3","text":"A walk is bounded by a spawn budget and a token budget and leaves a run record."},{"id":"c4","text":"The walker is an experimental surface until promoted."}]},"proposed":"On explicit request, an agent drives a running application along mapped journeys inside an isolated fixture, records what it observed into the flows map, and proposes end-to-end tests as PRD tasks without committing them.","under":"4fc05c48-48b0-4da3-8126-4fa237b924d9","title":"App walker (experimental)","type":"capability"}]
priority: "low"
tags:
  - "testing"
  - "hench"
  - "e2e"
  - "experimental"
source: "ndx-capture"
blockedBy:
  - "8395d344-9ba5-4319-8d47-cccd0f55d1b4"
  - "22e4c58c-6192-4640-bc57-f52f3c6f72b4"
---
