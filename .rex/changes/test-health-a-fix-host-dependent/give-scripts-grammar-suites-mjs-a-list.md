---
id: "c16b76fe-120a-469b-83f7-8b5ca01aa797"
type: "task"
title: "Give scripts/grammar-suites.mjs a list mode and point TESTING.md at it"
slug: "give-scripts-grammar-suites-mjs-a-list"
shortTitle: "Give grammar-suites a list mode"
summary: "The testing guide tells readers to run a command that only prints a usage error. This makes that command list the test suites that need grammars, so the guide's advice works."
description: "Codex review of #1195 (should-fix, TESTING.md:95). TESTING.md says the suites affected by missing grammars are listed by 'node scripts/grammar-suites.mjs', but with no arguments the script prints usage and exits 2, and with suite names it prints a boolean. The exported grammarSuites() returns the list. Add a list mode (no arguments, or --list) that prints one suite per line and exits 0, keep the existing <suite,...> mode unchanged for its callers (CI uses it), and make TESTING.md show the working command. Add a test for the list mode. Patch changeset only if a published package changes (scripts/ is root-only, so likely none)."
acceptanceCriteria:
  - "Running the command TESTING.md shows prints every grammar suite, one per line, and exits 0"
  - "The existing '<suite,...>' invocation behaves exactly as before, and its callers are unchanged"
  - "A test covers the list mode; no existing test is skipped, weakened or deleted and no timeout raised"
priority: "medium"
---
