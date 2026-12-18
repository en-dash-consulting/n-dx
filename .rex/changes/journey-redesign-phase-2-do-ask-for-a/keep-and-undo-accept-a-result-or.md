---
id: "7c2fadc4-54c2-41a0-bfce-9cff60b410d4"
type: "task"
title: "Keep and Undo: accept a result, or restore the project to its save point"
slug: "keep-and-undo-accept-a-result-or"
shortTitle: "Keep and Undo: accept results, or restore a save point"
summary: "Gives every finished build two honest choices: keep it, or put the project back exactly as it was."
description: "Depends on the save-point task. Add two server actions for a finished run and wire them to the Result page.\n\nKeep: mark the result accepted. Apply the change's product amendments the way today's apply step does, so the user never has to apply by hand. Nothing in the working folder changes.\n\nUndo: restore the working folder to the run's save point: tracked files, staged state as far as it can be reproduced, and untracked files that existed then; remove files the build created. Move the branch back to the HEAD recorded at the save point when the build committed. Mark the change as not done.\n\nUndo must be safe: refuse while a run is active in that folder; take a fresh save point of the current state first, so Undo can itself be reversed; and detect edits made since the build finished. If the user changed files after the build, say so in plain words and list them before restoring, because Undo will roll those back too.\n\nBoth actions go through the PRD transaction path and are refused, with a plain message, while `ndx work` holds the workspace."
acceptanceCriteria:
  - "After Undo, the working folder's tree equals the save point's tree, including files that were uncommitted before the build, and files the build created are gone"
  - "After Undo, the branch points at the HEAD recorded at the save point"
  - "Undo takes a new save point first, and a test restores from it"
  - "Undo with edits made after the build lists those files and requires confirmation"
  - "Undo is refused while a run is active in the folder"
  - "Keep applies the change's amendments and changes no working file"
  - "Tests cover a build that committed, a build that did not, and a folder that was dirty before the build"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "journey-redesign"
  - "hench"
  - "web"
  - "git"
blockedBy:
  - "875c3e2a-1370-4914-9a9f-d11811bb741c"
---
