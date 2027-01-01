---
id: "28a8fa41-d363-4500-92d4-a84695ea128d"
type: "task"
title: "Store trust approvals per repository with a lifecycle and an explicit inherited state"
slug: "key-trust-records-by-repository-and-a"
shortTitle: "Per-repository approvals and inherited state"
summary: "Keep a record of exactly what each trust approval allows, per repository, so an outdated approval can be replaced or withdrawn, and keep inherited trust visibly separate from trust you gave a checkout yourself."
description: "Today `projectKey` hashes the checkout's real path and the record holds only path, digest and timestamp (`repo-trust.ts`, `readRepoTrustRecord`). A digest cannot be turned back into settings, so nothing can show what an approval allowed or diff against it.\n\nLook approvals up by the repository's git common directory. Each approval stores a versioned, secret-free description of the widening grants it covers, besides its digest. Approving a tighter configuration supersedes the older approval by default; the operator can deliberately keep several profiles. Revoke one approval or all of a repository's; revocation reaches running lanes before their next privileged operation, also when another lane is approving a change at the same moment.\n\n**Three-state decision.** The shared trust decision returns restricted, inherited or accepted, with the effective permissions of each, and every consumer reads those permissions rather than a restricted/not-restricted flag. Today `gateConfig` in `credential-routing.ts` returns the configured endpoints, API key variables and CLI paths for any checkout that is not restricted; an inherited checkout must get the same withholding a restricted one gets for those fields.\n\n**Credential grants.** Repository `guard.env.allow`, `apiKeyEnv`, endpoints, and any vendor CLI path (executor or pair reviewer, from `llm.<vendor>.cli_path` or `.hench/config.json` `claudePath`) that resolves inside a checkout of the repository. `resolveVendorCliEnv` hands vendor authentication to whatever that path runs, and a wrapper inside the checkout can change while the path stays the same. None of these is part of an approval another checkout can inherit; in an inherited checkout a vendor CLI path inside a checkout falls back to the operator's own binary or requires direct acceptance.\n\nExisting per-path records stay checkout-local. Widening one to repository scope verifies its old digest against the checkout's current config and asks once.\n\nDelivery order: ships together with the registration and review-queue tasks; inheritance stays off until all three exist."
acceptanceCriteria:
  - "Approvals are looked up by the repository's git common directory, and an approval in one repository never applies to another with the same fingerprint"
  - "Each approval stores a versioned, secret-free description of its widening grants that a later diff can be computed from"
  - "Accepting a tighter configuration supersedes the older approval unless the operator keeps both; a checkout back on the older configuration is restricted"
  - "Revoking one approval or all of a repository's takes effect in running lanes before their next privileged operation, including while another lane approves concurrently"
  - "The shared trust decision returns restricted, inherited or accepted with effective permissions, and credential routing withholds endpoints, API key variables and in-checkout vendor CLI paths for an inherited checkout as it does for a restricted one"
  - "Credential grants, including a vendor CLI path that resolves inside a checkout of the repository, are excluded from any approval another checkout can inherit"
  - "Existing per-path records keep working as checkout-local approvals; widening one to the repository checks its digest and asks once"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "57bec1e5-7e49-4eeb-b52e-be854c567981"
---
