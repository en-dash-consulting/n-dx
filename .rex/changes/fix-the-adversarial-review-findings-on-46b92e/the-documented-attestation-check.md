---
id: "1b4c111d-a32c-47a3-81a8-fa7165974851"
type: "task"
title: "The documented attestation check accepts a build attested by any workflow on any branch"
slug: "the-documented-attestation-check"
shortTitle: "Pin the preview attestation check to its workflow"
description: "Verdict: should-fix before the first preview is published. Severity medium (a verification users rely on proves less than it says).\n\nTrigger: someone with push access, or a compromised agent token, pushes a branch whose own workflow grants itself id-token and attestations write (no environment needed, so the main-only guard does not apply) and attests a malicious n-dx-Desktop-<v>-arm64-unsigned.dmg. The documented `gh attestation verify <file> --repo en-dash-consulting/n-dx` passes, because --repo checks only the source repository.\n\nEvidence: .github/workflows/desktop-preview.yml attest job comment (\"Proof the files came from this workflow on main\") and the release notes text; packages/desktop/RELEASING.md Unsigned preview step 4. The test only pins the string `gh attestation verify`.\n\nFix (recommended): document and put in the release notes `gh attestation verify <file> --repo en-dash-consulting/n-dx --signer-workflow en-dash-consulting/n-dx/.github/workflows/desktop-preview.yml --source-ref refs/heads/main --deny-self-hosted-runners`, correct the comment, and make the workflow test require --signer-workflow and --source-ref."
acceptanceCriteria:
  - "The release notes, RELEASING.md and the workflow comment give a verify command that pins the signer workflow and source ref"
  - "tests/unit/desktop-preview-workflow.test.js fails if the notes' verify command drops --signer-workflow or --source-ref"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
