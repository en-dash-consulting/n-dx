---
id: "edab34bd-1a97-4268-b3e9-286ebb211fbb"
type: "change"
title: "Build the Apple silicon standalone ndx on the Intel Mac runner"
slug: "build-the-apple-silicon-standalone-ndx"
shortTitle: "Apple silicon ndx on Intel runner"
summary: "The single-file n-dx download for Apple silicon Macs is built on machines GitHub is often short of, so the build gets cancelled and can hold up every download. This builds it on the easier-to-get Intel Macs instead, so releases keep that download."
intent: "Change only .github/workflows/standalone-exe.yml, docs/guide/standalone-executable.md and tests/unit/build-exe.test.js, plus the PRD record. No build script change, no Node version pin, no other workflow, no changeset (no published package changes).\n\nWhy: hosted Apple silicon runners are scarce. On the pull request for change bc675eb2 the darwin-arm64 job was cancelled after 15 minutes with \"The job was not acquired by Runner of type hosted even after multiple attempts\". The attach job needs every build, so one cancelled build leaves a release with no downloads at all. The user chose to move this build to the Intel runner and keep the download, knowing that CI then no longer starts the Apple silicon file.\n\nChecked on an Apple silicon Mac: `build-exe.mjs --target=darwin-arm64` run by the x64 Node v24.24.0 under Rosetta gives an ad hoc signed arm64 ndx that runs --version, which, the rex, sv and hench help, and ndx init in a terminal without Node.\n\nWorkflow: in the matrix, darwin-arm64 gets runner macos-15-intel, the same as darwin-x64. An Intel Mac cannot run an arm64 program, so the two smoke-test steps (\"Smoke test\" and \"Smoke test init in a terminal without Node\") get an `if:` that leaves out only darwin-arm64; the second keeps its Windows exclusion. Add one step that runs only for darwin-arm64 and fails unless, for both dist-exe/darwin-arm64/ndx and dist-exe/darwin-arm64/app/ndx, `lipo -archs` prints exactly arm64 and `codesign --verify --strict` passes. Archive, upload and attach stay as they are, so the archive keeps its name. Correct the header comment, which says each target builds on its own native runner and the smoke test runs the binary that ships, and say in one short comment beside the matrix entry why it builds on Intel and is not started. Change nothing else in the file: another open pull request edits the setup and cache steps.\n\nDocs: the guide's paragraph about the workflow says it builds every target on its own native runner and smoke-tests each binary. Say instead that the Apple silicon build is made on an Intel Mac and is checked for its architecture and signature but not started there.\n\nTests: in the existing \"the Standalone executables workflow\" describe, add checks that darwin-arm64 and darwin-x64 both build on macos-15-intel, that no build needs an Apple silicon runner, that only darwin-arm64 is left out of the smoke tests on top of the existing Windows exclusion, and that darwin-arm64 gets the architecture and signature step for both copies. Do not weaken, skip or delete any existing test and raise no timeout."
acceptanceCriteria:
  - "The Standalone executables workflow builds darwin-arm64 on macos-15-intel and no build in it needs an Apple silicon runner"
  - "Every other target still runs both smoke-test steps as before, with only the existing Windows exclusion on the init step"
  - "The darwin-arm64 build fails unless both the plain and the sealed copy are arm64 only and have a valid signature"
  - "The darwin-arm64 archive keeps its name and is still uploaded and attached to a release"
  - "The workflow comments and the standalone executable guide say that the Apple silicon build is made on an Intel Mac and is not started there"
  - "A unit test fails if darwin-arm64 moves back to an Apple silicon runner, if another target loses a smoke test, or if the architecture and signature check goes away"
  - "Only the workflow, the guide, tests/unit/build-exe.test.js and the PRD record change"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"bc675eb2-f9e7-4d9e-9aea-02082980de93"}
tags:
  - "standalone-exe"
  - "macos"
  - "ci"
source: "ndx-capture"
---
