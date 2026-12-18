---
id: "9af66550-43f9-401c-8877-e5de992f1feb"
type: "task"
title: "Remove discovered members that are no longer found"
slug: "remove-discovered-members-that-are-no"
description: "registerDiscovered only ever adds members. Repositories skipped or gone on a later run stay in the config, where they are aggregated from stale analyses or make the whole run throw and exit 1."
acceptanceCriteria:
  - "A later --discover drops members it added that it no longer finds, and keeps members the user added by hand"
  - "A test covers a removed repository"
priority: "medium"
source: "ndx-adversarial-review"
---
