---
id: "2871f9d7-aa08-4765-bc3f-4de87b94d6bc"
type: "change"
title: "hub-codex-admission tests read the developer's real Codex config"
slug: "hub-codex-admission-tests-read-the"
shortTitle: "Codex admission tests read real config"
summary: "Eleven dashboard tests pass or fail depending on the Codex settings of whoever runs them, and fail outright where that file cannot be read."
intent: "Found on 2026-12-21 running the hub tests inside the macOS command sandbox: 11 of 15 cases in packages/web/tests/integration/hub-codex-admission.test.ts fail with 'Unsupported Codex Sidecar provider capability: the user config could not be read with confidence'. admitCodexHub (src/server/sidecar/hub-codex.ts) calls readSidecarCodexProvider(process.env, ...), which reads $CODEX_HOME/config.toml or ~/.codex/config.toml. The test mocks resolveVendorCliEnv to a temporary CODEX_HOME but leaves process.env alone, so the developer's own ~/.codex/config.toml is read. In the sandbox that read is denied (not ENOENT), so admission refuses. Outside it the result depends on what that file selects. The file is on main. A different cause from change ed20e77d (ps refused)."
acceptanceCriteria:
  - "Every task under this change is completed"
touches:
  - "6ba40421-b660-40fb-9c7d-70651bb863e1"
priority: "medium"
source: "ndx-capture"
---
