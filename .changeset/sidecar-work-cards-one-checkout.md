---
"@n-dx/web": patch
---

Two Sidecar work cards approved at the same moment no longer both start runs in one checkout: one starts, and the other answers `Nothing started:` naming it (experimental, `web.sidecar`).

Each card's own check reads the repository's worktrees before it starts, so two approvals that overlapped both passed it. The start now reserves the checkout in the same step that reserves the task, and a card's start is refused while another task is starting or running there from the dashboard. The dashboard's own Start button is unchanged.
