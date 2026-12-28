---
id: "16df7a58-0f48-440b-a921-aaa55b4ae013"
type: "change"
title: "A pyenv Python fails with exit 126 inside the tool sandbox"
slug: "a-pyenv-python-fails-with-exit-126"
shortTitle: "pyenv Python usable in sandbox"
summary: "On machines that install Python with pyenv, tests that start Python inside hench's sandbox fail because the sandbox cannot read pyenv's files in the home folder. The sandbox should treat pyenv like the other language toolchains it already allows read-only."
intent: "Found by the loopback lane (5d2f01d8). packages/web/tests/unit/server/routes-run-commands.test.ts (lifecycle tests) fails in the confined gate with exit code 126. Cause, measured at ea4fc523c: PATH's python3 is the pyenv shim ~/.pyenv/shims/python3, a bash script under the home directory, which the tool sandbox cannot read: \"bash: ~/.pyenv/shims/python3: Operation not permitted\", exit 126. It is not a Seatbelt exec rule and not a missing exec bit: /usr/bin/python3 runs with exit 0 under the same profile. The test's guard isExecutableOnPath(\"python3\") passes because stat (file-read-metadata) is allowed, so the test runs instead of skipping.\n\nnodeToolchainRoots in packages/llm-client/src/sandbox.ts already grants read-only toolchain roots named by environment variables (PNPM_HOME, NVM_DIR, VOLTA_HOME, FNM_DIR, npm_config_store_dir, GOROOT, GOPATH, CARGO_HOME, RUSTUP_HOME); hench's tool sandbox (packages/hench/src/guard/sandbox.ts) passes them as readOnlyRoots. PYENV_ROOT is set on pyenv machines (here ~/.pyenv). Decided: add PYENV_ROOT to that list, read-only, so the shim and the Python it execs are readable; the home credential denies still come last and win."
acceptanceCriteria:
  - "With PYENV_ROOT set, its directory is a read-only root of the tool sandbox on Seatbelt and bubblewrap; nothing else under the home directory is added and the credential denies still win."
  - "The routes-run-commands lifecycle tests pass inside the confined gate on a machine whose python3 is a pyenv shim."
  - "No test is skipped, excluded or weakened and no timeout is raised."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "medium"
discoveredFrom: {"item":"5d2f01d8-b803-4af3-8538-075a12c09468"}
tags:
  - "hench"
  - "llm-client"
  - "sandbox"
source: "ndx-capture"
---
