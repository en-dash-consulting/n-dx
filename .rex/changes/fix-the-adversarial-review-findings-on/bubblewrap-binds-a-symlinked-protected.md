---
id: "5ba92270-6d9a-47d6-926a-52792a082b45"
type: "task"
title: "bubblewrap binds a symlinked protected path to its target, so a tool child can read files outside the sandbox"
slug: "bubblewrap-binds-a-symlinked-protected"
shortTitle: "bwrap binds follow symlinks out of the project"
description: "Verdict: must-fix. Severity critical (security hole). Introduced for the PRD paths by #1229; the same pattern was already present for the git control files and the git-hook read-only paths.\n\nTrigger (Linux, bubblewrap, legacy layout): no production caller sets SandboxPolicy.placeholders, so an absent masked path (`.ndx/`) can be created by a confined child. Spawn 1 runs `mkdir .ndx && ln -s ~ .ndx/rex`. On spawn 2 planBwrap sees `.ndx` as a directory and masks it with --tmpfs, then `hostPathKind(.ndx/rex)` (statSync, follows the link) says dir and the readable loop emits `--ro-bind <proj>/.ndx/rex <proj>/.ndx/rex`. bwrap resolves the source on the host, so the home directory appears read-only inside the mask: `.ndx/rex/.ssh/id_rsa` and `.ndx/rex/.ndx/auth.token` are readable. homeSecretPaths masks only the real paths, not this alias. Variant (ndx layout): `.hench/config.json` created as a symlink to the auth token. Same pattern: an absent `.git/info/attributes` or `.git/hooks` created as a symlink, then ro-bound by the git.readOnly loop.\n\nEvidence: packages/llm-client/src/sandbox.ts planBwrap, the readable loop (`for (const path of readableProjectPathsFor(...)) if (kindOf(path)) args.push(\"--ro-bind\", path, path)`), the git.readOnly loop and the readOnlyProjectPathsFor loop; hostPathKind uses statSync. Verified by reading; no Linux bwrap host was available for a live repro.\n\nReachability: any tool child under bwrap (test gate, validation commands, API-loop run_command) on Linux. Not covered: the bwrap unit tests inject exists/isDir only and have no symlink case.\n\nFix options: (a, recommended) before binding a path that lies inside a writable root, resolve its real path and bind it only when that lies inside a writable root or a read root the policy already grants; otherwise do not bind it. Inject the real-path probe so unit tests can cover it, and add a live bwrap test. Cheap; closes all three loops. (b) bwrap --ro-bind-fd on an O_PATH|O_NOFOLLOW descriptor: race-free but needs fd plumbing and a newer bwrap."
acceptanceCriteria:
  - "planBwrap never emits a bind whose source is a path inside a writable root that resolves outside the writable roots and the granted read roots"
  - "A unit test with an injected real-path probe shows `.ndx/rex`, `.rex`, `.hench/config.json` and `.git/hooks` symlinked to the home directory are not bound, while a symlink resolving inside the project still is"
  - "A live bubblewrap test (skipped without a backend) shows a confined child cannot read a file outside the sandbox through a symlinked `.ndx/rex` on the next spawn"
priority: "critical"
tags:
  - "ndx-adversarial-review"
  - "severity:critical"
source: "ndx-adversarial-review"
---
