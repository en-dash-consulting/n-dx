---
id: "05a8cece-550f-4a25-9cb2-0e1275e72eb1"
type: "change"
title: "Hench sandbox grants git config symlink targets so git works with dotfile-managed config"
slug: "hench-sandbox-grants-git-config"
shortTitle: "Sandbox follows git config symlinks"
summary: "When a developer's git settings files are links into a dotfiles folder, the macOS sandbox around autonomous runs blocks every git command, so runs fail. This lets the sandbox read the linked files themselves, without opening up the folders around them or any credential file."
intent: "Hench's three macOS sandbox builders (tool children in `createToolSandbox`, the Claude CLI in `createVendorCliSandbox`, and git hooks in `prepareConfinedHooks`) grant read access to `~/.gitconfig` and `~/.config/git` by their unresolved paths. Seatbelt matches the path a symlink resolves to, so when `~/.config/git/config`, `~/.config/git/ignore` or `~/.gitconfig` is a symlink into a dotfiles repo (a common dotfile-manager setup), every git command inside an `ndx work` run fails with `fatal: unable to access '~/.config/git/config': Operation not permitted`. Reproduced with `buildSeatbeltProfile` + `sandbox-exec -f <profile> git status` (exit 128; exit 0 once both symlink target files are granted). Fix: one shared helper in hench's guard that returns today's two roots plus the resolved target files of `~/.gitconfig` and each entry directly under `~/.config/git`, never their parent directories and never anything that is or resolves to a credential path."
acceptanceCriteria:
  - "Tool, vendor-CLI and git-hook sandboxes all take their git config read roots from one shared helper"
  - "git commands inside a confined run work when the operator's git config files are symlinks into another directory"
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
priority: "high"
tags:
  - "hench"
  - "sandbox"
  - "macos"
  - "git"
---
