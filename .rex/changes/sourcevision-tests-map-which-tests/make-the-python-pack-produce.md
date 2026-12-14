---
id: "08d75343-5be6-42f1-88f0-3527b96053d1"
type: "task"
title: "Make the Python pack produce testBehaviors facts for subprocess, socket, HTTP, sleep and clock calls"
slug: "make-the-python-pack-produce"
shortTitle: "Python pack produces testBehaviors"
summary: "Shows the pack contract working for a language other than JavaScript: Python tests that start processes, open ports, call the network or sleep are recognised by the Python pack, not by sourcevision."
description: "In `packages/lang-python` (queries under `queries/`, code in `src/`), add `testBehaviors` to the pack's `produces` and return lang-kit `TestBehaviorFact`s (with `module` set to the resolved module) when the kind is requested:\n- spawn: `subprocess.run/call/check_call/check_output/Popen`, `os.system`, `os.popen`, `os.spawn*`, `asyncio.create_subprocess_*`\n- bind: `socket.socket(...).bind`, `.listen(`, `http.server.HTTPServer`/`ThreadingHTTPServer`, `socketserver.*Server`, `uvicorn.run`\n- network: `requests.*`, `httpx.*` (not `httpx.AsyncClient(app=...)`/`TestClient` in-process clients), `urllib.request.urlopen`, `http.client.HTTPConnection`, `socket.create_connection`\n- sleep: `time.sleep`, awaited `asyncio.sleep` with a non-zero argument\n- wall-clock: `time.time`, `time.monotonic`, `datetime.now`/`utcnow`\nResolve through import aliases the way the existing `python-clients` rules do; reuse that machinery rather than a second resolver.\n\nTests in the pack's own suite for each kind and for an aliased import. In sourcevision, one integration test through `tests/helpers/workspace-pack.ts` (skipped when the grammar is not built) showing a Python file under `tests/unit/` gets its `behaviors` in tests.json with `source: \"pack\"`, through the same code path as the JS/TS builtin facts. Update the Python section of `packages/sourcevision/AGENTS.md` in one sentence. Patch changesets for `@n-dx/lang-python` and, if touched, `@n-dx/sourcevision`.\n\nIf you run the analyzer on a real project, use the worktree build (`node packages/sourcevision/dist/cli/index.js analyze --fast <dir>`), never `ndx` on PATH, and never commit `.sourcevision/` output."
acceptanceCriteria:
  - "Spawn, sleep and network patterns for Python come from the Python pack through the pack contract: the pack lists testBehaviors in produces and returns TestBehaviorFact for each of spawn, bind, network, sleep and wall-clock, covered by the pack's tests"
  - "A Python test file under a unit directory gets its behaviors in tests.json with source \"pack\", shown by a sourcevision integration test that skips when the grammar is not built"
  - "No Python-specific pattern is added to sourcevision"
priority: "high"
tags:
  - "lang-python"
  - "testing"
  - "pack-contract"
blockedBy:
  - "fa36d94b-b2aa-40f3-b7c6-448fe01e507b"
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
---
