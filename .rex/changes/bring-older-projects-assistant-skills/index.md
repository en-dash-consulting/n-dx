---
id: "68fd9a40-82fe-4eef-9ee1-ca0237912c4d"
type: "change"
title: "Bring older projects' assistant skills up to date when n-dx adds new ones"
slug: "bring-older-projects-assistant-skills"
summary: "Projects set up with an older n-dx never receive skills added in later releases: caos and n-site have no adversarial-review or product-map skill. n-dx should notice the missing skills and install them, so every project gets the full skill set after an upgrade."
intent: "Reported as \"the ndx adversarial review skill is not exported to other projects that initialize ndx\". Investigation: the export path itself works. `writeVendorSkills()` in `packages/core/assistant-assets.js` writes every skill in `assistant-assets/manifest.json`; `ndx-adversarial-review` has been in that manifest since b6be7f7f8 (2026-08-25, first released in @n-dx/core@0.5.1), and the installed 0.10.4 package ships it. Projects initialized after that (graview, terrarium_site, MagicGameHelper, Test, wow-new-project) have it under both `.claude/skills/` and `.agents/skills/`.\n\nThe gap is staleness: skills are written only when `ndx init` runs, so a project initialized before a skill shipped never gets it. `caos` (skills written 2026-08-28) and `n-site` (2026-08-26) lack both `ndx-adversarial-review` and `ndx-graview`, and nothing tells their users the skill set is out of date after upgrading n-dx. The immediate workaround is re-running `ndx init` in each; this change makes the drift visible and the refresh cheap and safe."
acceptanceCriteria:
  - "When the installed n-dx manifest lists a skill missing from a project's `.claude/skills/` or `.agents/skills/`, ndx reports it, naming the missing skills and the command that installs them"
  - "A single command refreshes the n-dx-owned skill files and the skill listings in the generated AGENTS.md/CLAUDE.md without re-running the rest of init's setup"
  - "The refresh leaves skill directories n-dx did not write (e.g. `map`, `graview-*`) untouched"
  - "Refreshing a project that lacks `ndx-adversarial-review` installs it for both Claude Code and Codex, and the generated instruction files list it"
  - "A test turns a fixture project with a pre-0.5.1 skill set into one that is detected as stale and then refreshed"
touches:
  - "731dadee-9474-4f8d-8342-0040a57da8c4"
priority: "high"
tags:
  - "assistant-assets"
  - "ndx-init"
  - "skills"
source: "ndx-capture"
---
