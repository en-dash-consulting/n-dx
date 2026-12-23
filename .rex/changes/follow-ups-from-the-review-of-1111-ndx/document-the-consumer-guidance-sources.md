---
id: "5f4d14f2-3a51-48fc-ba7c-905f7c1c1357"
type: "task"
title: "Document the consumer guidance sources and the managed block in project-guidance.md"
slug: "document-the-consumer-guidance-sources"
description: "packages/core/assistant-assets/project-guidance.md:152-160 (and so the root CLAUDE.md and AGENTS.md) still says 'ndx init generates every assistant's instruction file from one source, project-guidance.md' and never mentions consumer-guidance.md, consumer-claude-addendum.md or the managed block. The design invariant does not say where consumer text belongs."
acceptanceCriteria:
  - "The Assistant Instruction Files section names the consumer sources and the managed block, and where consumer-facing text belongs"
  - "tests/e2e/instruction-alignment.test.js and the AGENTS.md size budget still pass"
priority: "low"
source: "ndx-adversarial-review"
---
