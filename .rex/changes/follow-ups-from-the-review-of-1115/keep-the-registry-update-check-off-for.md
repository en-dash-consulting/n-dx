---
id: "974aa545-4cc6-46f8-814d-120e7a849bb9"
type: "task"
title: "Keep the registry update check off for ndx sv workspace --discover"
slug: "keep-the-registry-update-check-off-for"
description: "Main's no-network static-run allowlist does not include ndx sv workspace --discover, so the registry update check runs, and its e2e test never records network requests."
acceptanceCriteria:
  - "ndx sv workspace --discover makes no registry request"
  - "Its e2e test records network requests and asserts there are none"
priority: "low"
source: "ndx-adversarial-review"
---
