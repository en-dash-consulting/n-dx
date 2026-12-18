---
id: "b984f2d1-eba9-4cff-869d-0e51bb188bc1"
type: "task"
title: "Add the development flag, routes and page shell for the new layout"
slug: "add-the-development-flag-routes-and"
shortTitle: "Add dev flag, routes and page shell for new layout"
summary: "The frame every new page sits in: sidebar, status bar and project menu, switched on by one setting so the current dashboard is untouched for everyone else."
description: "Add a `features.*` key (suggested `features.web.journey`, default false) following the existing feature registry: the key list and help text in `packages/core/config.js`, the dashboard's registry, and `tests/e2e/config-help-features.test.js`.\n\nWhen the flag is on, the dashboard's landing route is the new Home and a new shell wraps the journey pages. When it is off, nothing changes. Add routes in `packages/web/src/viewer/route-state.ts` for home, building (one build and all builds), result, about (top level and one area). Every existing route keeps working in both states.\n\nShell, matching the prototype (`mockups/ndx-simple-desktop/index.html`): a resizable sidebar with sections Needs you (pinned), Projects and Building now; a status bar; and a title-bar project menu whose first entry is About, above the project switcher. Sections fold and reorder; state persists per browser. Use the existing design tokens in `packages/web/src/viewer/styles/tokens.css`; add no new colours.\n\nPages themselves are separate tasks; this one may render an empty placeholder per route. Read `packages/web/AGENTS.md` for the viewer layering before adding files."
acceptanceCriteria:
  - "A features key, default false, is listed in ndx config help and passes the features help test"
  - "With the flag off, the landing route and every existing route render exactly as before"
  - "With the flag on, the landing route renders the new shell and each new route resolves"
  - "The project menu opens from the title bar, lists About first, and closes on Escape or an outside click"
  - "The architecture-policy and domain-isolation tests pass, and a patch changeset for @n-dx/web and @n-dx/core is included"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
---
