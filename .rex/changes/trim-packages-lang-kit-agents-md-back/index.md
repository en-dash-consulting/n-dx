---
id: "703ade2a-5d3a-40db-b7bd-ac761f80e99c"
type: "change"
title: "Trim packages/lang-kit/AGENTS.md back inside the Codex instruction budget"
slug: "trim-packages-lang-kit-agents-md-back"
summary: "After the rebase, the lang-kit package notes plus the root notes are 153 bytes too long for Codex to read whole. Shorten this change's own additions so the whole file still reaches every assistant."
intent: "tests/e2e/agents-md-size-budget.test.js fails after rebasing onto main 3901c045b: 'packages/lang-kit: 30873 bytes (packages/lang-kit/AGENTS.md, over by 153)' against the 30720-byte budget (Codex's 32768 project_doc_max_bytes minus a 2 KiB margin). Root AGENTS.md is 20328 bytes and lang-kit's is 10545. This change added text to packages/lang-kit/AGENTS.md (declarations in PRODUCED_FACT_KINDS, a site's notice and include candidates with their total, DeclarationsFact, a cron entry's crontab file and line, the parse report's empty lists). Tighten the wording in packages/lang-kit/AGENTS.md by at least 153 bytes, preferably with ~100 bytes of headroom, without dropping any fact the file states and without moving content into the root AGENTS.md. Detail that does not fit may move to a doc under docs/ that the file links to."
acceptanceCriteria:
  - "tests/e2e/agents-md-size-budget.test.js passes"
  - "Every fact packages/lang-kit/AGENTS.md states before the edit is still stated, either in the file or in a doc it links to"
  - "Only packages/lang-kit/AGENTS.md (and any docs/ file it newly links to) changes; root AGENTS.md is untouched"
touches:
  - "30dec248-87be-46ef-b244-8eff20c67026"
priority: "high"
source: "ndx-adversarial-review"
---
