---
id: "ab71d1f8-f3e6-44d7-a284-11bc32cebe80"
type: "task"
title: "Replace llm-client's local test server with a fake connection, keeping one real-socket test"
slug: "replace-llm-client-s-local-test-server"
shortTitle: "Fake connection for local provider tests"
summary: "Let the local-model provider tests simulate streaming, stalls, drops and outages without opening a port, while one real test still proves actual connection errors and early headers."
description: "Group 2 of the mock-network plan. Deferred until #1172, #1195 and #1207 merge; set back to pending then. 14 tests start a real local server: 12 in packages/llm-client/tests/unit/local-provider-streaming.test.ts and 2 in local-provider-retry.test.ts (freePort probe, then refused connects and a server that comes up later). local-api-provider.ts calls global fetch at three sites and already takes an optional sleep in LocalApiProviderOptions and LocalFetchOptions. Decided: add an optional fetch the same way, defaulting to global fetch; both option types are exported from public.ts, so this is an additive public change with a patch changeset for @n-dx/llm-client. #1207 does not touch these files; only the register rows depend on it. Network-specific assertions keep a real socket (3da7b2db)."
acceptanceCriteria:
  - "LocalApiProviderOptions and LocalFetchOptions take an optional fetch, used at every fetch site in local-api-provider.ts and defaulting to global fetch, so behaviour without it is unchanged; a patch changeset for @n-dx/llm-client describes the option."
  - "A fake connection passed as that fetch can stream with gaps, stall before the first token, drop mid-stream, refuse, and come back after a set number of refusals; its errors have undici's shape (TypeError fetch failed with cause.code ECONNREFUSED, ECONNRESET or UND_ERR_SOCKET)."
  - "The 14 tests run on the fake connection with the same assertions; neither file calls listen() or connects a socket, loopback included, shown by a scoped spy on listen and connect, and both listens rows are removed from tests/unit-tier-register.md."
  - "An integration test under packages/llm-client/tests/integration keeps a real socket for a refused connection's real error code, a real mid-stream drop, and headers arriving before the first token, the property that avoids the 300 s UND_ERR_HEADERS_TIMEOUT; it shows that property under a lowered headersTimeout on a test dispatcher, raises no timeout and is listed as needing this change's isolated network."
  - "A deliberately broken client (a stream assembler that drops the last chunk, or retry treating ECONNREFUSED as fatal) fails the fake-connection tests."
  - "Both files pass in a confined Hench gate run with sandbox.network \"none\" on a scratch checkout, with the run log attached to the PR and no sandbox or trust setting changed; no test is skipped, excluded or weakened."
priority: "high"
tags:
  - "testing"
  - "loopback"
  - "network-mocks"
  - "llm-client"
source: "ndx-capture"
---
