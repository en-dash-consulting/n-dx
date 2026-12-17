---
id: "4cb3647c-2ff4-4007-bf8b-81bdb11278d0"
type: "task"
title: "Warn when a tree kill could not read the process table"
slug: "warn-when-a-tree-kill-could-not-read"
shortTitle: "Warn on an unread process table"
summary: "When n-dx stops a test run or an agent and cannot confirm every child process stopped, it prints a warning that says which lookup failed, instead of staying silent."
description: "Carry the tree kill's result (from the unread-table task) to the callers that can tell a user.\n\n- `packages/llm-client/src/exec.ts`: `stopChild` keeps the `terminateProcessTree` result and the exec result carries it (additive field) when the command was killed by timeout or abort.\n- `packages/hench/src/tools/test-runner.ts`: when the gate's command was killed and the result says the table was unread, or read from a source without process state, the gate's output prints a warning naming the lookup command(s) that could not be run (for example \"could not run `ps`\"), and saying that child processes may still be running. Keep `describeTermination`'s existing messages; add the warning alongside.\n- `packages/hench/src/process/run-interrupt.ts`: same warning on an interrupt-driven kill, through hench's existing output.\n- Imports cross into llm-client only through `packages/hench/src/prd/llm-gateway.ts` (type imports too).\n- Check the other callers (`web/src/server/routes-run-commands.ts`, `llm-client/src/vendor-session.ts`, `codex-model-list.ts`, `codex-scratch-env.ts`, `parent-watch.ts`, hench `cli-loop.ts`): they keep compiling and working because the result is additive. Add a warning only where the caller already has a logger; list what was done in the closing note.\n\nTests: hench unit tests for the warning text from a fabricated kill result (unread; read without state; read with state gives no warning). llm-client test that exec carries the result after a timeout kill."
acceptanceCriteria:
  - "A caller that receives an unread-table result prints a warning naming the command that could not be run"
  - "The hench test gate and run interrupt print that warning; a read table with state prints none"
  - "exec's result carries the tree kill's result after a timeout or abort kill"
  - "hench reaches llm-client only through llm-gateway.ts"
  - "Every other terminateProcessTree caller still compiles and behaves as before; the closing note lists each and what changed"
priority: "medium"
tags:
  - "llm-client"
  - "hench"
  - "process-lifecycle"
blockedBy:
  - "421bb39e-7999-438d-9832-ce42969670a2"
---
