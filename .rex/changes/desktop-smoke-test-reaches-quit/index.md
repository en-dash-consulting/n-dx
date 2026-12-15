---
id: "0b65d893-a8db-4511-9afd-7dcf5c854cef"
type: "change"
title: "Desktop smoke test reaches quit, relaunch and teardown"
slug: "desktop-smoke-test-reaches-quit"
summary: "The desktop smoke test stops silently after its theme check and leaves the sample hub running. This follow-up makes it finish its quit, relaunch and cleanup checks."
intent: "Follow-up from the operator's first real run of `pnpm --filter @n-dx/desktop smoke` (4f23937b9): steps 01–09 pass, then the script hangs at app quit and skips its fixture teardown."
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"8fbc23b1-709a-483c-89c7-e7beca1211a4","run":"a2b7bb64-0f3b-464f-aca5-bb4096863083"}
tags:
  - "desktop"
  - "testing"
---
