---
id: "34327deb-ebb4-4c14-87ab-30a92e48f802"
type: "task"
title: "Work sets: MCP get_next_task reports a blocked work set as an error"
slug: "work-sets-mcp-get-next-task-reports-a"
description: "Gap from Hal's 2026-12-11 review of #1010. packages/rex/src/cli/mcp-tools/get-next-task.ts returns the blocked message and the blocked field for a work set whose open units cannot be picked, but not with isError: true, while rex next exits 1 and ndx work does not report success. Set isError: true for a blocked set, keeping the message and the blocked field. A finished set, and plain nothing-left with no work set, stay non-error."
acceptanceCriteria:
  - "get_next_task on a blocked work set returns isError: true with the blocked field and message; a test covers it"
  - "get_next_task on a finished set or with nothing actionable and no work set is not an error"
  - "A patch changeset for @n-dx/rex describes it"
priority: "medium"
---
