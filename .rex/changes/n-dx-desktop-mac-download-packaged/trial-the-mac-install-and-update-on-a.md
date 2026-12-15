---
id: "3336af9f-9359-4844-a04f-5924444d0626"
type: "task"
title: "Trial the Mac install and update on a clean Mac, then publish the download page"
slug: "trial-the-mac-install-and-update-on-a"
shortTitle: "Clean-Mac trial and download page"
summary: "Proves the install and update work for someone who has never used n-dx, then puts the download button on the docs site."
description: "- On a Mac or a fresh macOS user account with no n-dx: download, install, follow first-run setup, open a repository, update from one version to the next. Repeat on an Intel Mac if one is available, and say so if not.\n- Include one run started from the dashboard and one waiting in the queue. The beta covered those states only with unit tests.\n- Add a Desktop page to `docs/`: requirements, download button, first run, updates and turning them off, uninstalling, and known limits. Link it from the docs home page and the README.\n- The button links to the release asset for the current version, updated in the same step as the update feed, so both always name the same version.\n\nThe trial is done by a person; an agent can write the page and the checklist.\n\nSuggested model: Sonnet 5.5."
acceptanceCriteria:
  - "The trial checklist is completed on a Mac that never had n-dx, with results recorded"
  - "A dashboard-started run and a queued run have been seen in the app"
  - "The docs page's button downloads the current signed version, and the page and the update feed name the same version"
priority: "medium"
tags:
  - "desktop"
  - "docs"
  - "release"
blockedBy:
  - "d3b05bed-e248-48fd-ae4a-644c61dc4766"
  - "8e7a20c8-8843-401a-af76-a40a8efc9051"
  - "39fb8b0e-2b88-4d86-8f0c-953c8f562bf2"
---
