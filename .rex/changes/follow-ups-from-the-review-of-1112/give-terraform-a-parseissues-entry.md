---
id: "ed2152bb-d24e-4108-9c5e-3c84a2cc82a0"
type: "task"
title: "Give Terraform a parseIssues entry when it runs"
slug: "give-terraform-a-parseissues-entry"
description: "public-surface.md and the ImportsSummary doc say a pack missing from parseIssues did not run. Terraform is listed in manifest.packs when it runs, but its parse report is dropped (analyzers/terraform-infrastructure.ts around line 148, result.parse unused; cli/commands/analyze.ts around 880-887), so it never gets a parseIssues entry and the two fields disagree."
acceptanceCriteria:
  - "A run in which Terraform analysed files records a parseIssues entry for it"
  - "Every pack in manifest.packs has a parseIssues entry, and a test checks that"
priority: "medium"
source: "ndx-adversarial-review"
---
