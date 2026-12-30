---
id: "a5fe1ad7-92ff-4b27-8a81-e8269aab56a7"
type: "task"
title: "Point hub-codex-admission's config read at the test's own directory"
slug: "point-hub-codex-admission-s-config"
shortTitle: "Hermetic Codex config in admission tests"
summary: "The Codex admission tests stop reading the real settings file of the person running them."
description: "Give the test its own CODEX_HOME in process.env for each case (restored afterwards), so readSidecarCodexProvider reads the fixture directory. Do not change admitCodexHub to suit the test unless reading process.env there is itself wrong."
acceptanceCriteria:
  - "The 15 cases pass inside the macOS sandbox and outside it"
  - "A case fails if admission reads a config outside the test's own directory"
priority: "medium"
source: "ndx-capture"
---
