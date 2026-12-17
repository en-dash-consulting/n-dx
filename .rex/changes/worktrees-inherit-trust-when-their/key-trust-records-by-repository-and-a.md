---
id: "28a8fa41-d363-4500-92d4-a84695ea128d"
type: "task"
title: "Key trust records by repository and a set of approved fingerprints"
slug: "key-trust-records-by-repository-and-a"
shortTitle: "Key trust records by repository and approved fingerprints"
summary: "Store trust once per repository as a list of approved settings, so a new worktree with settings you already approved is trusted straight away."
description: "Today `projectKey` hashes the checkout's real path, so each worktree has its own record in `<ndx home>/trust/`. Key the record by the repository's git common directory instead, and hold a set of approved fingerprints rather than one. `evaluateRepoTrust` reports trusted when the checkout's fingerprint is in the set. Existing per-path records migrate into their repository's set. Records stay mode 0600 in a 0700 directory."
acceptanceCriteria:
  - "Two worktrees of the same repository with identical execution config both evaluate as trusted after one is accepted"
  - "A checkout of a different repository with the same fingerprint is not trusted by that acceptance"
  - "Existing per-path trust records keep working after the change, migrated into their repository's approved set"
  - "ndx trust accept adds the current fingerprint to the set without removing earlier ones"
priority: "high"
source: "ndx-capture"
---
