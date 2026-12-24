---
id: "8cd81635-5d21-4f5f-b3f3-ec71a2cd0a66"
type: "task"
title: "Work sets: bring #1010's changesets up to date with the 1.0.0 freeze"
slug: "work-sets-bring-1010-s-changesets-up"
description: "From Hal's 2026-12-11 re-check of #1010. The changesets were written when rex was 0.10.5 and speak of the soft freeze. rex, hench and core are now 1.0.1, and docs/architecture/public-surface.md freezes the PRD schema and MCP surfaces at 1.0.0: a breaking change needs a major version. This PR adds the MCP tool assign_to_branch, an any argument on get_next_task and the optional state field delivery: { branch }, and narrows get_next_task, rex next and ndx work to the branch's work set when it has one. .changeset/work-picks-from-work-set.md quotes 'Nothing left in this branch's work set; --any picks outside it', which the code no longer prints. Follow .claude/skills/ndx-release-notes/SKILL.md."
acceptanceCriteria:
  - "No work-set changeset mentions the soft freeze; .changeset/work-sets-soft-freeze-note.md is rewritten (or replaced) to state the compatibility impact under the 1.0.0 freeze: the tool, argument and state field are additive, and selection changes only on a branch with assignments, where --any opts out."
  - "Every work-set changeset stays a patch bump (the user decided patch on 2026-12-14) with scoped package names: @n-dx/rex, @n-dx/hench and @n-dx/core."
  - "Every message a changeset quotes matches what the code prints now."
  - "pnpm changeset status passes."
priority: "high"
source: "ndx-adversarial-review"
---
