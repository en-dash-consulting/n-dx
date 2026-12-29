---
id: "1fc05640-4a3d-42ba-bc35-bcb0567249bd"
type: "task"
title: "A manual workflow builds the unsigned Apple silicon preview in CI and drafts its prerelease"
slug: "a-manual-workflow-builds-the-unsigned"
summary: "Builds the preview from a public commit on GitHub's own Macs, checks it the same way as a signed release, records where it came from, and leaves a draft for a person to publish."
description: "New .github/workflows/desktop-preview.yml, separate from desktop-release.yml (which needs Apple secrets and stays unchanged). workflow_dispatch only, refused on any ref but main; runs in the desktop-release environment (reviewer approval); no secrets used. Job on a macOS arm64 runner: refuse a version whose desktop-v<version> tag or release (draft included) exists; typecheck, test and build @n-dx/desktop; package:mac --arch=arm64 ad-hoc (no NDX_DESKTOP_SIGN_IDENTITY); check with sealed-runtime.mjs --check --require-run, electron-fuses.mjs --check, codesign --verify --deep --strict, and tests/smoke/desktop.smoke.mjs; name the artifacts n-dx-Desktop-<version>-arm64-unsigned.dmg|zip; write SHA256SUMS.txt; attest build provenance with actions/attest-build-provenance (pinned by SHA like the repo's other actions; id-token and attestations write only in that job); create a DRAFT prerelease desktop-v<version> titled 'n-dx Desktop <version> (unsigned preview, Apple silicon)', never Latest, with notes saying it is unsigned and not notarized and linking https://docs.n-dx.dev/desktop/. Least-privilege permissions; every action pinned to a full SHA. Add tests in the style of tests/unit/desktop-release-workflow.test.js holding these rules, and a short 'Unsigned preview' section in packages/desktop/RELEASING.md."
acceptanceCriteria:
  - "desktop-preview.yml runs only by hand from main, in the desktop-release environment, uses no secrets, and every action is pinned to a full SHA (tests)"
  - "It builds only arm64, runs the sealed-runtime, fuse, codesign and smoke checks, names artifacts with -unsigned, writes SHA256SUMS.txt and attests build provenance (tests)"
  - "It refuses an existing desktop-v<version> tag or release and creates only a draft prerelease, never Latest (tests)"
  - "RELEASING.md describes the preview run; the existing desktop-release workflow tests still pass"
priority: "high"
---
