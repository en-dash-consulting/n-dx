---
id: "86311a27-6723-4d19-9add-14c294b1244b"
type: "change"
title: "Override es-toolkit to a fixed version so the dependency audit passes"
slug: "override-es-toolkit-to-a-fixed-version"
shortTitle: "Override es-toolkit to fixed version"
summary: "Moves a small helper library used by the terminal interface to a version without a known security flaw. Until this lands, the required security check fails on every pull request."
intent: "GHSA-mc5p-3gj7-h877 (high, published 2026-12-22) affects es-toolkit >=1.26.0 <1.53.1. pnpm-lock.yaml locks 1.52.0, reached only through packages/core > ink@8.0.0 (range ^1.52.0), so `pnpm security:audit` fails on every branch. Exposure is low: the flaw is in compat `template` and ink imports only `throttle`.\n\nMake exactly these text edits and no others. The run's sandbox has no registry access, so do not run pnpm install, update or audit; these lines are the output pnpm 10.33.0 already produced for this override, and the operator checks them outside the sandbox with a clean frozen install and the audit.\n\n1. package.json, pnpm.overrides: add a comma after the last entry `\"vue@<3.5.42\": \"^3.5.42\"` and append `\"es-toolkit@>=1.26.0 <1.53.1\": \"^1.53.1\"`.\n2. pnpm-lock.yaml, top-level overrides: after `  vue@<3.5.42: ^3.5.42` add `  es-toolkit@>=1.26.0 <1.53.1: ^1.53.1`.\n3. pnpm-lock.yaml, packages: rename `  es-toolkit@1.52.0:` to `  es-toolkit@1.54.0:` and set its resolution to `{integrity: sha512-FJGi3boRWj37yPXkjLxSJnz0NZoDrBZbmWFz1EBu4bi57oeiOubUrucPwm4TEF4z5G4RIfD28utqMrXa/evTNQ==}`.\n4. pnpm-lock.yaml, snapshots: `  es-toolkit@1.52.0: {}` becomes `  es-toolkit@1.54.0: {}`.\n5. pnpm-lock.yaml, ink@8.0.0 snapshot dependencies: `      es-toolkit: 1.52.0` becomes `      es-toolkit: 1.54.0`.\n\nNo changeset: no package source changes, the root override is not published, and an empty changeset can stall the release. Do not change minimumReleaseAge, the audit level or add an audit ignore. The semver (moderate) and hono (low) advisories are out of scope."
acceptanceCriteria:
  - "package.json pnpm.overrides has es-toolkit@>=1.26.0 <1.53.1 set to ^1.53.1"
  - "pnpm-lock.yaml records that override and resolves es-toolkit to 1.54.0; no other package changes version"
  - "A clean pnpm install --frozen-lockfile succeeds and pnpm security:audit exits 0, checked by the operator outside the run's sandbox"
  - "minimumReleaseAge, the audit level and audit ignores are unchanged"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "critical"
source: "ndx-capture"
---
