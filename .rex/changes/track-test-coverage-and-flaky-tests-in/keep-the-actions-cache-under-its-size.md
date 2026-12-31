---
id: "c83292f7-733d-46c0-95b6-5707fac39aca"
type: "task"
title: "Keep the Actions cache under its size limit"
slug: "keep-the-actions-cache-under-its-size"
summary: "Our CI cache is over its size limit, so useful entries can be thrown away and builds redo work. Removing duplicates keeps it useful."
description: "The repository's Actions caches measured 10.69 GB on 2026-12-29 against GitHub's 10 GB limit. Save caches only from main, restore them everywhere, and show the total in the Test health report.\n\nFACTS, from the 67 caches on 2026-12-29:\n- main holds 3.6 GB: grammars 1.2, pnpm stores 1.3, CodeQL 1.1.\n- Other refs hold 7.1 GB: grammars 4.6, pnpm stores 2.5. A cache saved on a PR can only be read by that PR, so these help nobody else.\n- Most of the 4.6 GB is standalone-exe.yml: it runs on PRs that touch it and by hand, not on pushes to main. Its key has the architecture in it, so main has nothing to restore and each PR saves its own full set, about 2.4 GB for six targets.\n- setup-node with `cache: pnpm` saves at the end of a job, only when the job passed and the key missed. The macOS job on main has been failing, so main lacks its macOS store and PRs save their own.\n\nDO:\n1. A small local composite action under .github/actions/ for the pnpm store: restore with actions/cache/restore, exact key first, then the same system's latest. Save with actions/cache/save only when github.ref is refs/heads/main and the exact key missed, right after the install, so a failing test does not lose it. Do not rely on setup-node's internal key names. Turn setup-node's cache off where this is used (`package-manager-cache: false`), since recent versions turn it on by themselves.\n2. Use it in ci.yml (every job that installs), macos-full.yml, test-health.yml and standalone-exe.yml. docs.yml runs only on main or by hand: use it there too if that is simpler than an exception.\n3. Grammar downloads: the same restore-everywhere, save-from-main-only rule in ci.yml, macos-full.yml, test-health.yml and standalone-exe.yml. standalone-exe.yml may fall back to the key ci.yml saves for the same system: build-grammars.mjs checks every archive's SHA-256 on use and downloads what is missing.\n4. release.yml, desktop-release.yml and desktop-preview.yml keep their cache rules exactly as they are, codeql.yml too.\n5. Show the total from `actions/cache/usage` in the Test health report, marked when it is over 10 GB, with a comment the first time it goes over. A failed lookup says so.\n\nPinned SHAs with version comments, as everywhere. Check what tests/e2e/ci-*.test.js and tests/unit/build-exe.test.js read before changing steps, and keep the grammar cache's position before the grammar build.\n\nTESTS: a policy test that reads every workflow and local action: outside the four files in 4, nothing may save a cache except under the main-only condition, which rules out actions/cache, setup-node's `cache:` and an unconditional actions/cache/save. Prove it by checking it against today's ci.yml text before the change.\n\nNo changeset. Old caches are not deleted here: GitHub removes a cache nobody has read for 7 days."
acceptanceCriteria:
  - "Pull request runs restore main's caches and save none"
  - "A test fails when a workflow outside the release, desktop and CodeQL ones saves a cache from anywhere but main"
  - "main saves its pnpm store even when the job's tests fail"
  - "The nightly report shows the total cache size and marks it when it is over 10 GB"
  - "The release and desktop workflows' cache rules are unchanged"
priority: "low"
tags:
  - "trust-in-ci"
source: "ndx-capture"
blockedBy:
  - "9ff473c8-31c4-4dfb-82f7-26d22fd4da41"
---
