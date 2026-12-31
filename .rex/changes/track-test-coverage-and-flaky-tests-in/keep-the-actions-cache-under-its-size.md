---
id: "c83292f7-733d-46c0-95b6-5707fac39aca"
type: "task"
title: "Keep the Actions cache under its size limit"
slug: "keep-the-actions-cache-under-its-size"
summary: "Our CI cache is over its size limit, so useful entries can be thrown away and builds redo work. Removing duplicates keeps it useful."
description: "The repository's Actions caches measured 10.68 GB on 2026-12-28 against GitHub's 10 GB limit, with the same entries saved again under separate PR refs. Prefer saving caches only from main and restoring them on PRs; delete a closed PR's caches if that is not enough."
acceptanceCriteria:
  - "Pull request runs restore main's caches and save no duplicates of them"
  - "Total cache size stays under 10 GB over a week of normal use"
  - "The release and desktop workflows' cache rules are unchanged"
priority: "low"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
