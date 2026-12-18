---
id: "9b47c607-be75-4588-8d21-47e167244c36"
type: "task"
title: "Build the hermetic harness for spawned CLIs and the hostile-profile run"
slug: "build-the-hermetic-harness-for-spawned"
shortTitle: "Hermetic harness for spawned CLIs and hostile-profile run"
summary: "Gives every end-to-end test the same clean environment on Mac, Linux and Windows, and adds a deliberately awkward environment to flush out tests that depend on the machine they run on."
description: "Consolidate `tests/setup-session-env.js`, `setup-ndx-home.js`, `setup-sandbox-env.js` and `withSandboxedClaudeConfig` into one harness used by `tests/e2e/e2e-helpers.js` `run*` helpers and package e2e helpers. Add: a scrubbed PATH built as an allow-list computed on the runner (directories of node and git, `sh` from Git for Windows on Windows, system directories; keep PATHEXT and SystemRoot); a temp home per worker (HOME, XDG_CONFIG_HOME; on Windows USERPROFILE, APPDATA, LOCALAPPDATA); `core.excludesFile` pointing at an empty file; the fetch recorder loaded by default so network is refused unless a test opts in. macOS temp paths must be realpath'd (/var is a symlink). Add a hostile profile for macOS and Linux: decoy `ndx` and `rex` on PATH, a global gitignore with `.env`, a GOPATH that does not exist, an unusual injected memory size. Land the harness beside the existing setup files and remove them only after the Windows CI job is green."
acceptanceCriteria:
  - "Root and package e2e spawn helpers pass a harness-built environment, and a test asserts a decoy binary earlier on the ambient PATH is not found by a spawned CLI"
  - "A spawned CLI sees a temp home on all three operating systems, shown by a test that reads the home-derived paths the CLI reports"
  - "A spawned CLI that calls fetch without the test opting in fails the test with the URL it tried"
  - "The shell-spawn tests that depend on `sh` still pass on the Windows CI job"
  - "A documented command runs the root suite under the hostile profile on macOS and Linux and it passes"
  - "The old per-concern setup files are removed only in a commit whose CI run is green on all three operating systems"
priority: "medium"
source: "ndx-capture"
---
