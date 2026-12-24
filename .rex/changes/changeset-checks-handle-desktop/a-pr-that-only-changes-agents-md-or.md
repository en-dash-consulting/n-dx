---
id: "4d9faf27-1ba2-470e-b532-63e61fcda1db"
type: "task"
title: "A PR that only changes AGENTS.md or CLAUDE.md files needs no changeset"
slug: "a-pr-that-only-changes-agents-md-or"
shortTitle: "Changes to only AGENTS.md or CLAUDE.md files need no changeset"
summary: "Contributors who only edit the instruction files that coding assistants read are currently blocked until they write a release note, although those files never reach users. After this, such a change passes the release-note checks, while every other change still needs a note."
description: "PR #1255 adds four one-line CLAUDE.md files under packages/web/src/ and fails Build & Validate at \"Validate changesets\" (`changeset status --since=origin/main`). No package publishes an AGENTS.md or CLAUDE.md.\n\n1. .changeset/config.json: add \"changedFilePatterns\": [\"**\", \"!**/AGENTS.md\", \"!**/CLAUDE.md\"].\n2. .github/workflows/ci.yml, step \"Require changeset\": add ':!packages/*/AGENTS.md' ':!packages/*/CLAUDE.md' to the PKG_CHANGES git diff (a git pathspec * also matches /, so nested files count), and say in the step comment that the list mirrors changedFilePatterns. Leave the step's other behaviour alone.\n3. Do not exempt other Markdown (package READMEs are published) and do not exempt tests.\n\nTests, in the style of tests/e2e/ci-changeset-checks.test.js, including mutated copies that prove each regression is caught: both places exempt exactly these two file names and agree. Prefer behaviour over text: in a temporary git repository, run the installed changesets CLI's `status --since` with the real changedFilePatterns, and check the pathspecs with real git. Cases: nested and package-root AGENTS.md/CLAUDE.md alone pass; code, a test, README.md, package.json, a file named MYAGENTS.md, and AGENTS.md plus code still need a changeset. Keep it fast, offline and working on Windows.\n\nDocs: state the rule in RELEASING.md (\"Adding a changeset\") and in one sentence in .claude/skills/ndx-release-notes/SKILL.md, section 1. If a permission rule stops the skill edit, leave it and log the sentence for the operator. Do not re-record docs/analysis/prompt-token-baseline.*: the operator does that last, on a clean tree. No changeset for this work. Do not run the full test suite."
acceptanceCriteria:
  - "changeset status passes with no changeset when a branch changes only AGENTS.md or CLAUDE.md files, at any depth in a package"
  - "The Require changeset step in ci.yml exempts the same two file names and no others, and a test fails if the two places disagree"
  - "Code, tests, README.md, package.json, MYAGENTS.md, and AGENTS.md together with code still need a changeset"
  - "RELEASING.md and the ndx-release-notes skill state the exception"
priority: "high"
---
