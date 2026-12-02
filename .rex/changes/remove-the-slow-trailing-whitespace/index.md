---
id: "a15af47e-c695-4a32-9135-ef796c7ef249"
type: "change"
title: "Remove the slow trailing-whitespace regex from init's managed block"
slug: "remove-the-slow-trailing-whitespace"
summary: "Code scanning flags the pattern init uses to trim trailing whitespace before closing its managed block: on a long run of spaces it can take very long. Trim without a regex."
intent: "Follow-up from code scanning on the init-guidance change (4e51e54c, commit 'feat(core): init writes a managed block and keeps the project's own CLAUDE.md/AGENTS.md text'). CodeQL js/polynomial-redos (warning) flags `body.replace(/\\s*$/, \"\\n\")` in wrapManagedBlock, packages/core/assistant-assets.js: the regex engine retries `\\s*` from every whitespace position, so trimming a body with many trailing or interior spaces is quadratic."
acceptanceCriteria:
  - "wrapManagedBlock trims trailing whitespace without a backtracking regex and its output is unchanged for every existing input"
  - "CodeQL reports no polynomial-redos alert in packages/core/assistant-assets.js"
touches:
  - "72d599a7-a398-405e-850d-9ae79659b15e"
  - "406b4b7a-eab0-45e0-ba4c-b0b9bc9dc9b9"
priority: "high"
discoveredFrom: {"item":"4e51e54c-2da5-46d0-9728-f15f67685c7e"}
source: "ndx-capture"
---
