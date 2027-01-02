---
id: "f82b0c54-6952-4d85-a3b4-a7cea2195acc"
type: "task"
title: "Read PRD files in parallel when loading the PRD"
slug: "read-prd-files-in-parallel-when"
summary: "Loading a project's plan will take about a quarter of the time on large projects, so every command that reads it responds sooner."
description: "In `packages/rex/src/store/prd-model-reader.ts`, `readFolder` awaits each entry of a folder in turn, and `readFolderNode` reads a folder's `index.md` twice: once to see whether it exists and once to parse it. Read a folder's entries concurrently and read each `index.md` once.\n\nEntries push into shared collections as they finish (`ctx.warnings`, `ctx.folders`, `ctx.stateRows`, `ctx.folderState`), so a plain `Promise.all` would make their order depend on timing. Collect per entry and merge in the order the sequential code would have used.\n\nKeep the reads asynchronous: hench and long-running servers load the PRD through this reader, and blocking reads were slower anyway. Limit how many files are open at once; macOS allows 256 per process by default and one folder here holds hundreds of entries.\n\nChange only the reader and its tests. Add a patch changeset for `@n-dx/rex`."
acceptanceCriteria:
  - "loadPrdModel returns the same tree as before for a v2 PRD with nested folders, an inbox, leaf files and state rows"
  - "Warnings come back in the same order as the sequential reader gave them, on every run, including for skipped folders, invalid nodes and orphan state rows"
  - "The folders, stateRows and folderState collections a caller passes in hold the same entries in the same order as before"
  - "The number of files open at once has a fixed upper limit, and a test covers a folder with more entries than that limit"
  - "Each index.md is read once per load"
  - "A read error other than a missing file still rejects the load"
  - "No synchronous file reads are added"
priority: "high"
tags:
  - "performance"
  - "rex"
source: "ndx-capture"
---
