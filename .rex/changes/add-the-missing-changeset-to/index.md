---
id: "bb925c12-5162-4cd2-bf30-9a0136c9d0a9"
type: "change"
title: "Add the missing changeset to Dependabot PR 1210 (@types/pdfkit 0.17.7, jsdom 31.3)"
slug: "add-the-missing-changeset-to"
shortTitle: "Changeset for Dependabot PR 1210"
summary: "A routine update of two development tools fails the release check because it carries no release note. This adds the short note so the update can land."
intent: "Dependabot PR 1210 (branch dependabot/npm_and_yarn/dev-dependencies-8312b17d78) bumps two devDependencies: @types/pdfkit 0.17.6 -> 0.17.7 (packages/sourcevision) and jsdom 31.2.0 -> 31.3.0 (packages/sourcevision, packages/web). CI's Build & Validate fails at \"Validate changesets\" (`pnpm exec changeset status --since=origin/main`): \"Some packages have been changed but no changesets were found.\"\n\nRuns as one task. Add ONE new file, .changeset/dev-deps-pdfkit-types-jsdom.md, with patch bumps for \"@n-dx/sourcevision\" and \"@n-dx/web\" (scoped names), modelled on .changeset/routine-dependency-bumps.md: a lead line starting \"Internal:\" saying these are development-only dependency updates with no behaviour change, then one line naming the two bumps. Follow .claude/skills/ndx-release-notes/SKILL.md. Do NOT use an empty changeset (it can block publishing). Do NOT run pnpm install, and do NOT touch any package.json, pnpm-lock.yaml, source or test file.\n\nVerify with `pnpm exec changeset status --since=origin/main` (should list sourcevision and web as patch). The operator runs CI; no full test suite is needed for this metadata-only change."
acceptanceCriteria:
  - "A new .changeset/*.md file gives @n-dx/sourcevision and @n-dx/web a patch bump using their scoped names"
  - "Its text says the update is development-only with no behaviour change, names both bumps, and follows the ndx-release-notes rules"
  - "pnpm exec changeset status --since=origin/main exits 0"
  - "No package.json, lockfile, source or test file changes"
touches:
  - "8eaa2e3d-abe4-42aa-89c9-226e9877f2b6"
priority: "high"
run: {"tier":"light","skipTestGate":true}
tags:
  - "dependencies"
source: "ndx-capture"
---
