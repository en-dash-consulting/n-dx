---
id: "c031ca4c-b292-45fa-92d9-5a9d5e64c755"
type: "task"
title: "Commit a task's files when the project is a folder of a larger repository"
slug: "commit-a-task-s-files-when-the-project"
summary: "In a project inside a bigger repository, a finished task failed if the agent forgot to stage a file or a quick fix changed a file outside the project folder. Those files are now staged and committed."
description: "Found by a fresh review, reproduced, and older than this stack. It matters more now because quick reviewers also see changes outside the project folder, so a fix can land there.\n\n`stageRunWork` (`packages/hench/src/agent/lifecycle/shared.ts`) takes its paths from `git status`, relative to the repository root, and passes them as `:(literal)<path>` to a `git add` that runs in the project folder. There git reads them relative to that folder, the add fails, nothing is staged and the run is refused. Use `:(top,literal)`, as the other calls in this file do.\n\n`deletedAmong` (`uncommitted-work-gate.ts`) joins the same root-relative paths to the project folder, so the refusal says an existing file was deleted and suggests `git rm --cached` for it. Check existence from the repository root. Look at the commands this gate prints as well: pasted in the project folder they must act on the files they name, without changing what a project at the repository root prints.\n\nLook for other places in `packages/hench/src` that pass root-relative paths to git or the file system from the project folder, and fix those on the path from a finished task to its commit.\n\nTests, failing before the change, with `autoCommit` off and a project in a folder of a larger repository: the agent forgets to stage one file; a quick review fix changes a file beside the project; a refusal prints commands that work from the project folder. A project at the repository root is unchanged.\n\nChangeset: patch for `@n-dx/hench`, its own file, since this affects every `ndx work` run."
acceptanceCriteria:
  - "A task in a project nested in a larger repository completes and commits files the agent did not stage"
  - "The printed recovery commands act on the files they name when run in the project folder"
priority: "medium"
tags:
  - "review-fixes"
  - "pr-3"
  - "nested-projects"
source: "ndx-capture"
---
