---
id: "98fec8a7-dc74-48d1-88cb-492d161efe52"
type: "task"
title: "Key the shared test Git config by a hash of its content"
slug: "key-the-shared-test-git-config-by-a"
summary: "Stops two checkouts running tests at once from overwriting each other's Git test config."
description: "Review finding on tests/setup-session-env.js. Every vitest worker writes the same file, $TMPDIR/ndx-test-git-<uid>/gitconfig, and points GIT_CONFIG_GLOBAL at it. A worktree on main writes a different gitconfig (no core.excludesFile = no-excludes). When both run with the same TMPDIR, the second replaces the first's file through the atomic rename and drops core.excludesFile, so a developer whose global ignore ($XDG_CONFIG_HOME/git/ignore) lists .env sees tests/unit/git-preflight.test.js:442 fail: git status --porcelain loses '?? .env'. Reproduction: load this setup, then load main's setup in a second process with the same TMPDIR, then run git status in a repo with an untracked .env. Fix: name the config file by a short hash of gitConfigContent (for example gitconfig-<sha256 first 12 hex>), so workers with identical content still share one file and different revisions each keep their own. Keep the existing write-only-when-different and rename-from-staging behaviour and its staging-file cleanup. Add a test that two different contents resolve to different paths and identical content to the same path, and that loading a second, different config does not change the file the first one's GIT_CONFIG_GLOBAL points at."
acceptanceCriteria:
  - "Two setup revisions with different gitConfigContent write different files under the per-user directory, and identical content shares one"
  - "A test reproduces the cross-revision overwrite and passes with the fix"
  - "git-preflight.test.js passes with .env in the developer's global Git ignore"
  - "Only test infrastructure changes"
priority: "high"
source: "ndx-capture"
---
