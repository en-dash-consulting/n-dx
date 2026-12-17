---
id: "aa7e6367-57ad-4f4e-8751-135e86e9fa5f"
type: "task"
title: "The build job's existing-release check runs with a read-only token, which does not list draft releases"
slug: "the-build-job-s-existing-release-check"
shortTitle: "Draft check runs without draft visibility"
description: "Resolution (decided 2026-12-17): correct the docs instead of adding a job. A preflight job with contents: write would break the workflow's rule that only publish holds contents write, so the build job keeps its read-only token and the docs now say what it can see: published releases and tags, not drafts. An existing draft is refused by publish, after the build and the attestation; RELEASING tells the operator to delete a stale draft before a new run. Still not confirmed in a live run that a contents: read GITHUB_TOKEN omits drafts (GitHub documents drafts as listed to push access only).\n\nOriginal finding: the build job's existing-release lookup runs with contents: read, which does not list draft releases, so a second run for a version with a draft builds and attests a second binary under the same file names before publish refuses. RELEASING step 1 and the PR body claimed drafts were included."
acceptanceCriteria:
  - "RELEASING.md and the workflow comments say the build job's lookup cannot see draft releases and that publish refuses an existing draft"
  - "No job other than publish holds contents: write"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
