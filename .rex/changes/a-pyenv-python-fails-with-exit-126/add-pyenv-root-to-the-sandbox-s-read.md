---
id: "01503d58-28a5-4a62-900a-59286e7a6075"
type: "task"
title: "Add PYENV_ROOT to the sandbox's read-only toolchain roots"
slug: "add-pyenv-root-to-the-sandbox-s-read"
shortTitle: "PYENV_ROOT as toolchain root"
summary: "Lets the sandbox read the pyenv installation, the same way it already reads nvm, Go and Rust installations, so sandboxed tests can start Python."
description: "See the parent change for cause and evidence. Add \"PYENV_ROOT\" to the environment variables nodeToolchainRoots reads in packages/llm-client/src/sandbox.ts (beside NVM_DIR, GOPATH, CARGO_HOME, RUSTUP_HOME), and update its doc comment, which today speaks only of a Node toolchain. Do not add any other path under the home directory and do not derive roots from PATH entries."
acceptanceCriteria:
  - "nodeToolchainRoots returns PYENV_ROOT when it is set and nothing new when it is not; a unit test covers both."
  - "A live Seatbelt test (skipped only where no sandbox backend exists, like the existing live tests) runs a script under a temporary PYENV_ROOT through a shim-style bash wrapper inside the tool sandbox and it exits 0; without PYENV_ROOT in the policy the same command exits 126."
  - "packages/web/tests/unit/server/routes-run-commands.test.ts passes inside the tool sandbox on a machine whose python3 is a pyenv shim."
  - "A patch changeset for @n-dx/llm-client, written per .claude/skills/ndx-release-notes/SKILL.md."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "medium"
tags:
  - "llm-client"
  - "sandbox"
source: "ndx-capture"
---
