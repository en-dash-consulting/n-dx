---
id: "00806b35-89f4-4ca2-85af-e04e1f69358d"
type: "task"
title: "Only a separate attest job can sign the preview's build provenance"
slug: "only-a-separate-attest-job-can-sign"
summary: "The job that signs the preview's proof of origin installs and runs no project code, so a compromised dependency cannot sign files the workflow never built."
description: "Overnight call by the top-level hub (overnight-judgement-calls.md), from this session's review of 1fc05640. In .github/workflows/desktop-preview.yml the build job holds id-token: write and attestations: write while it runs pnpm install and the whole build, so a compromised dependency could mint the OIDC token and sign provenance for arbitrary files. Move attestation into a separate 'attest' job: needs build; downloads the desktop-preview artifact; checks SHA256SUMS.txt (sha256sum --check --strict) before attesting and fails on any mismatch; runs actions/attest-build-provenance on the two -unsigned files; runs no pnpm install, no build and no project script. Only attest holds id-token: write and attestations: write. The build job drops to contents: read. publish needs attest (as well as guard and build). Every action stays pinned by full SHA (reuse the pins already in the file). Change nothing else in the workflow; do not touch desktop-release.yml. Update the RELEASING.md 'Unsigned preview' step 4 to say attestation happens in its own job."
acceptanceCriteria:
  - "tests/unit/desktop-preview-workflow.test.js fails on the previous workflow (build holding id-token) and passes on the new one"
  - "The test fails if any job other than attest has id-token or attestations write, or if attest has a pnpm install, build or project-script step"
  - "attest needs build, checks SHA256SUMS.txt strictly before attesting, and publish needs attest; build has only contents: read"
  - "Every action is pinned by a full SHA; desktop-release.yml is unchanged; the desktop-release and desktop-preview workflow tests pass"
priority: "high"
---
