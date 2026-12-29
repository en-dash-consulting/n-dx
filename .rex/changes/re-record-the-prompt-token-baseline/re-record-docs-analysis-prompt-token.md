---
id: "aac445eb-bea2-4820-93b2-0c4021f49a51"
type: "task"
title: "Re-record docs/analysis/prompt-token-baseline.md with prompt-census --write"
slug: "re-record-docs-analysis-prompt-token"
description: "Run the command tests/e2e/prompt-census.test.js names: node scripts/prompt-census.mjs --write. It rewrites docs/analysis/prompt-token-baseline.md so it matches the repo's current prompt surfaces (skills 26737 tokens after the ndx-release-notes SKILL.md paragraph). Do not edit the skill or any other file by hand; no changeset (no package source changes)."
acceptanceCriteria:
  - "tests/e2e/prompt-census.test.js passes"
  - "The only file changed besides PRD state is the baseline written by scripts/prompt-census.mjs --write"
priority: "high"
source: "ndx-adversarial-review"
---
