---
id: "98dc3d90-f06a-4794-b1a2-6979e426841c"
type: "task"
title: "Three Seatbelt sandbox tests fail when GOPATH or another toolchain root names a folder that does not exist"
slug: "three-seatbelt-sandbox-tests-fail-when"
shortTitle: "Sandbox tests without ~/go"
summary: "Makes three sandbox tests pass on a computer whose Go folder was never created, so a real failure is not hidden among false ones."
description: "Tests only. In packages/llm-client/tests/unit/sandbox.test.ts the live tests call realpathSync on every nodeToolchainRoots() entry. With GOPATH set to a folder nobody created, realpathSync throws ENOENT and the test fails before it starts a child. Product code keeps a missing root as given.\n\nFix these tests: \"seatbelt: a confined tool child reads .rex and .hench/config.json, writes neither, and cannot read a run record\", \"seatbelt: runs a script through a shim under PYENV_ROOT\", \"seatbelt: cannot run the same shim when PYENV_ROOT is not in the policy\", and the live bwrap link tests that use the same pattern. Resolve a root that exists and keep a missing one as given: existsSync(r) ? realpathSync(r) : r. A small shared helper in the test file is fine.\n\nLeave the validation-slot test (\"a confined child reads and writes the slot, and cannot read the token or credential store\") alone: pull request 1195 already changes those lines, and a second edit would conflict. Do not skip, weaken or delete a test, change an assertion or raise a timeout. No product code and no changeset."
acceptanceCriteria:
  - "With GOPATH naming a missing folder, the PRD and hench-config test and both pyenv Seatbelt tests pass on macOS with their assertions unchanged"
  - "The validation-slot live test is not edited"
  - "No file outside packages/llm-client/tests changes, apart from PRD state"
priority: "medium"
tags:
  - "ndx-adversarial-review"
source: "ndx-adversarial-review"
---
