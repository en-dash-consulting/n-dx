---
id: "fa36d94b-b2aa-40f3-b7c6-448fe01e507b"
type: "task"
title: "Add a testBehaviors fact kind to the lang-kit pack contract, with JavaScript and TypeScript patterns held in lang-kit"
slug: "add-a-testbehaviors-fact-kind-to-the"
shortTitle: "testBehaviors fact kind in the pack contract"
summary: "Gives language packs a standard way to report that a test starts a process, opens a port, calls the network, sleeps or reads the clock, so sourcevision never hard-codes one language's rules."
description: "In `packages/lang-kit/src/pack-contract.ts`:\n- `TEST_BEHAVIOR_KINDS = [\"spawn\", \"bind\", \"network\", \"sleep\", \"wall-clock\"]` and `TestBehaviorFact { kind; line; callee /* the call as written */; module?: string /* the module the callee resolves to, when known, so a consumer can tell whether the test mocks it */; awaited?: boolean }`.\n- `FileFacts.testBehaviors?: readonly TestBehaviorFact[]` (document order), and `\"testBehaviors\"` in `PRODUCED_FACT_KINDS` (a pack produces it in a later task).\n- Follow how `dynamicCode` was added (commit 263d95e1b) for every place a new kind has to appear (contract tests, `isFactKind`, lang-runtime's fact reader if it enumerates kinds).\n\nJavaScript/TypeScript has no pack: sourcevision parses it itself, the same built-in exception the package AGENTS.md records for C#. So that its patterns still do not live in sourcevision, put them in lang-kit as a pure data table on the TypeScript language facts (e.g. `typescriptTestBehaviorPatterns` in `src/typescript.ts`, exported from the index): module + callee pairs per kind, e.g. spawn = `child_process` spawn/exec/execFile/fork/*Sync, `execa`; bind = `net`/`http`/`https` createServer, `.listen(`; network = `fetch`, `http(s).request/get`, `net.connect`, `undici`, `axios`; sleep = awaited `setTimeout` promise, `timers/promises` setTimeout, `new Promise(r => setTimeout(r, n))`; wall-clock = `Date.now`, `new Date()`, `performance.now`. Fake-timer calls (`vi.useFakeTimers`, `vi.advanceTimersByTime`) are not sleeps; say so in the table's doc comment, and give the table the mock-call names (`vi.mock`, `jest.mock`) the analyzer uses to mark a behavior `mocked`.\n\nDesign-owner condition: the table must be applied so that it yields exactly the `TestBehaviorFact` shape a pack emits. Export from lang-kit a pure matcher (e.g. `matchTestBehavior(table, { module, callee, awaited })` → `TestBehaviorFact | undefined`) or shape the table so the engine's matching is generic; either way sourcevision then has one code path for pack facts and builtin facts, and the Python pack exercises the same path.\n\nlang-kit rules hold: no dependencies, pure, no I/O. Update `packages/lang-kit/AGENTS.md`'s fact-kind paragraph (one or two sentences; the size budget test caps instruction files). Patch changeset for `@n-dx/lang-kit` (and any other package whose files change)."
acceptanceCriteria:
  - "lang-kit exports TestBehaviorFact, TEST_BEHAVIOR_KINDS and FileFacts.testBehaviors, and testBehaviors is in PRODUCED_FACT_KINDS, covered by lang-kit's contract tests"
  - "The JavaScript/TypeScript spawn, bind, network, sleep and wall-clock patterns are a data table exported by lang-kit, applied so they yield the same TestBehaviorFact shape a pack emits, and sourcevision holds no per-language pattern list"
  - "lang-kit still declares no dependencies and its architecture-policy checks pass"
  - "lang-kit AGENTS.md names the new kind; a patch changeset for @n-dx/lang-kit is added"
priority: "high"
tags:
  - "lang-kit"
  - "testing"
  - "pack-contract"
blockedBy:
  - "ebb78250-00a4-48e6-a4cb-0a0792af8c1c"
---
