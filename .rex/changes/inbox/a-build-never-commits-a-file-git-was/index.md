---
id: "9cfc04f7-616f-4aa5-a6ff-2a92202246c7"
type: "change"
title: "A build never commits a file git was told to ignore when it started"
slug: "a-build-never-commits-a-file-git-was"
summary: "A build that edits .gitignore can commit a private file, such as one with passwords, without a word. It should leave such a file out and say so."
intent: "A build that changes `.gitignore` can commit a file the person kept out of git on purpose, such as one with passwords. It can happen in any ordinary build today, with a clean folder and no special option; nothing is said, and the run is completed. If the branch is pushed afterwards, the file goes along.\n\nHow to see it (a fresh reader, 2026-12-31, at `8521d6b9f`, with a stand-in for the AI):\n\n1. A repository with `.gitignore` holding the line `secret.env`, everything committed.\n2. Make `secret.env` with `PASSWORD=SECRET`. `git status` is clean, so nothing stands in the way of a build.\n3. `ndx work --task=<id> --yes --skip-test-gate .`, where the AI does its work and also takes that line out of `.gitignore` (an AI that tidies the file, or rewrites it, does the same).\n4. The run ends as completed. `git log -1 --name-only` lists `secret.env` beside the build's own files.\n\nCause: n-dx stages everything that is not ignored when the build ends (`packages/hench/src/agent/lifecycle/shared.ts`, and the paths that stage in `process/unsaved-files.ts` for `--keep-unsaved`). Whether a file was ignored when the build started is not known by then.\n\nWhat should happen: before the AI starts, remember which files are there and ignored (`git ls-files --others --ignored --exclude-standard --directory -z`, which names an ignored folder once and stays small). When the work is staged, a path among them, or inside one of those folders, is not committed. The run says which file it left out and why, in plain words, and whether it then ends as completed or as failed is to be decided: leaving it out changes nothing for the person, but the build's `.gitignore` then shows the file as new in git. A file the build itself made is not affected, and neither is one the person had force-added.\n\nThe same has to hold for a commit the AI makes itself: it can't be prevented, so it is found afterwards, named, and the run fails.\n\n`--keep-unsaved` refuses such a commit already (its own task); this one is for every other run, and for the quick review's and the test repair's commits."
acceptanceCriteria:
  - "A file that was there and ignored when the build started is in none of the commits of that run, when the build takes its line out of .gitignore, deletes .gitignore or adds a rule that lets it in"
  - "The run says in plain words which file it left out of the commit"
  - "A commit the AI made itself that holds such a file is found, named, and fails the run"
  - "The same holds for the commits of the quick review and of the test repair"
  - "A file the build made, and one the person had force-added, is committed as today"
  - "A build that leaves the ignore rules alone commits the same as before, with no noticeable extra time in a project with a large ignored folder"
priority: "high"
source: "ndx-capture"
---
