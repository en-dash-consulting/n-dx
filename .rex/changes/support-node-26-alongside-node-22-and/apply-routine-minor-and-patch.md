---
id: "ecc40afd-5ba7-4a1a-854e-4b7b209a62c8"
type: "task"
title: "Apply routine minor and patch dependency bumps"
slug: "apply-routine-minor-and-patch"
summary: "Brings n-dx's everyday dependencies up to their latest compatible versions, so later upgrades start from current ground."
description: "Minor and patch updates available as of 2026-12-04: vitest 5.1, vite 8.4, Playwright 1.65, @types/node, @types/react, @modelcontextprotocol/sdk 1.32.2, react-router-dom, axe-core, d3, web-tree-sitter 0.27.2. Out of scope: major upgrades (@anthropic-ai/sdk 1.x, preact 11, ora 10, jsdom 31, pdfkit 0.21, @changesets/changelog-github 2, graview 0.2), each its own change. Respect pnpm-workspace.yaml's minimumReleaseAge."
acceptanceCriteria:
  - "The listed minor and patch versions are applied, or a skipped one is named with the reason"
  - "No major version changes"
  - "pnpm-lock.yaml is updated and the build, typecheck and affected tests pass"
  - "Patch changesets cover the published packages whose runtime dependencies change"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "f847cbba-d88f-42f0-9f2a-1c547bfac219"
---
