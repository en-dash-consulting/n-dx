---
id: "cae0b8c4-2e88-4919-a878-6c6156a8302e"
type: "task"
title: "Drop the invalid ws://[::1]:* source from the dashboard CSP connect-src"
slug: "drop-the-invalid-ws-1-source-from-the"
shortTitle: "Remove invalid IPv6 WebSocket source from dashboard CSP"
summary: "The newest Chrome rejects one entry in the dashboard's security policy and prints an error on every page. That entry never matched anything, so removing it changes no behaviour and clears the error."
description: "`PAGE_CSP` (`packages/web/src/shared/response-headers.ts:35`) has `connect-src 'self' ws://localhost:* ws://127.0.0.1:* ws://[::1]:*`. Chromium 160 (Playwright 1.66.0's Chrome Headless Shell 160.0.8195.19) rejects `ws://[::1]:*` as an invalid source and logs a console error on every dashboard and hub page. That error fails 54 tests in `tests/e2e-ui/navigation.spec.ts`.\n\nRemove only that token. The result must be exactly `connect-src 'self' ws://localhost:* ws://127.0.0.1:*`. Nothing else in `PAGE_CSP`, `STRICT_CSP` or `SAME_ORIGIN_FRAME_PAGE_CSP` changes. Why this is safe:\n- The CSP3 host-source grammar has no IPv6-literal form, so the token could never match in a conforming browser.\n- Nothing listens on ::1. The project server, the hub and the sidecars bind 127.0.0.1 only (`server/start.ts:95`, `hub/hub.ts:72`, `hub/sidecars.ts:66`).\n- Every viewer WebSocket is same-origin (`location.host`: `viewer/base-path.ts:100`, `viewer/hooks/use-hub-session.ts:53`, `viewer/views/task-audit.ts:446`, the live-reload snippet in `server/routes-static.ts`). `'self'` covers them in CSP3 browsers. The explicit localhost and 127.0.0.1 entries stay as the fallback the existing comment describes.\n\nDo not touch `LOOPBACK_HOSTNAMES` in `shared/origin.ts` or the `[::1]` allowance in `server/sidecar/codex-provider.ts`: those are Host/Origin and URL checks, not CSP. Update the comment above `connect-src` to say why there is no IPv6 entry. In `packages/web/tests/unit/server/response-headers.test.ts`, pin the exact `connect-src` value, and add a check that no CSP constant contains a bracketed host. Add a patch changeset for `@n-dx/web`."
acceptanceCriteria:
  - "PAGE_CSP's connect-src is exactly `'self' ws://localhost:* ws://127.0.0.1:*`; every other directive of PAGE_CSP, STRICT_CSP and SAME_ORIGIN_FRAME_PAGE_CSP is unchanged."
  - "response-headers.test.ts pins that connect-src value and fails if any CSP constant contains a bracketed (IPv6-literal) host."
  - "With a fresh web build, navigation.spec.ts on Chromium 160 logs no 'invalid source' CSP console error on any page."
  - "A patch changeset for @n-dx/web describes the fix in user terms."
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "csp"
  - "security-headers"
---
