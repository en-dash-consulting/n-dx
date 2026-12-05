---
id: "369a3de4-d321-448d-8b11-61d29a418680"
type: "change"
title: "The analysis manifest records the project path relative to the checkout, not as an absolute path"
slug: "the-analysis-manifest-records-the"
shortTitle: "Manifest records a relative project path"
summary: "Analysis files that projects commit should not reveal a developer's user name or folder layout, or change from one machine to the next. The project is named from its folder or repository instead."
intent: "Reported by a downstream user. `ndx analyze` writes `.ndx/sourcevision/manifest.json` with `targetPath` set to the absolute path of the checkout (for example `/Users/<name>/...`). Projects that commit their analysis leak the local user name and folder layout, and the file changes on every machine.\n\nWrite sites on main (7e6097a3c): `packages/sourcevision/src/analyzers/manifest.ts:36`, `packages/sourcevision/src/cli/commands/init.ts:51` and `packages/sourcevision/src/analyzers/workspace-aggregate.ts:417`. Readers that derive the project name by splitting `targetPath`: `analyzers/llms-txt.ts:56`, `analyzers/context.ts:39`, `cli/mcp.ts:243` and `export/pdf-report.ts:401`.\n\nExpected: `targetPath` is written relative to the project (\".\"). Tools that need the directory resolve it at load time; the dashboard, MCP and PDF export name the project from the folder or the repository instead. An older manifest's absolute path still loads and is rewritten at the next analyze.\n\nRelated: issue #522 (on Windows the project name in CONTEXT.md, llms.txt and the PDF report is the full path), which the same naming change fixes. The reporter has a local fix with tests (a sourcevision `manifest-name.ts`, a schema note and a viewer title fallback); no open PR exists for it. Open PRs #1112 (manifest `schemaVersion` and `packs`) and #1115 (analyze without init) change the same manifest code, so expect overlap at merge."
acceptanceCriteria:
  - "ndx analyze and sv init write manifest.json targetPath as \".\", and the workspace aggregate writes member paths relative to the analysis root; no manifest written by analyze contains an absolute path."
  - "Every reader that needs the analysed directory resolves targetPath against the location of the analysis when it loads the manifest."
  - "CONTEXT.md, llms.txt, the PDF report and the MCP overview name the project from the folder name or the repository identity, not by splitting targetPath, on both POSIX and Windows paths."
  - "A manifest written before this change, with an absolute targetPath, still loads, and the next analyze rewrites it as a relative path."
  - "Tests cover the relative write, loading and rewriting a legacy absolute targetPath, and naming the project from a Windows-style path."
touches:
  - "b9d3a37a-9227-4a10-87ba-de286cec7fac"
priority: "medium"
tags:
  - "sourcevision"
  - "manifest"
  - "privacy"
  - "cross-os"
source: "ndx-capture"
---
