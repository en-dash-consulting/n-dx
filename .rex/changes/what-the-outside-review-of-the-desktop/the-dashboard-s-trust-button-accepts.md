---
id: "b59cfc14-2dc0-472d-b289-c680b2647ff5"
type: "task"
title: "The dashboard's trust button accepts only what it showed"
slug: "the-dashboard-s-trust-button-accepts"
summary: "When a project's settings change after the dashboard showed them, pressing Trust accepts nothing. The dashboard shows the new settings and asks again."
description: "Starts from pull request 1295 (`feat/desktop-ui-result`), with the tasks before it merged in. In `packages/web`.\n\n`packages/web/src/viewer/components/repo-trust-strip.ts` sends `{}` to `POST /api/trust/accept`, and the route takes a request without a digest for \"trust what is there now\". So settings that changed between the dashboard's look and the press are accepted by somebody who never saw them. The new pages already send the digest.\n\n1. The strip sends the digest of the view it shows.\n2. On 409 it shows the settings from the answer with the details open, says in one sentence that they changed since and that nothing was accepted, and the button is for the new ones.\n3. A request without a digest stays allowed for scripts that use the route today. Every caller of ours sends one: look for others in the viewer, `packages/desktop` and `packages/app`, and hold them to it with a test.\n\nFor every point: write the test that fails first, then the smallest change that makes it pass. Keep to the points; note anything else in the run's summary. A patch changeset for each published package that changes. In a test file that starts processes, also through a helper, every recursive removal is written `{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 }`. Everything a person reads is plain American English with no internal names."
acceptanceCriteria:
  - "When the settings change between the dashboard's look and the press, nothing is recorded, the new settings are shown, and pressing again accepts those"
  - "A test runs the strip's own request against the real route with a trust store of its own"
  - "No caller in this repository accepts settings without saying which ones it showed"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "8bf33b23-6143-4029-a9ae-f2465f2bc864"
---
