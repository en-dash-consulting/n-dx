---
id: "287eca4d-c27e-40da-a867-134591be0924"
type: "task"
title: "The sealed-runtime check expects the Go import edge sourcevision writes"
slug: "the-sealed-runtime-check-expects-the"
shortTitle: "Sealed check expects Go's package-level edge"
summary: "Packaging the Mac app fails on a new safety check that looks for the wrong kind of Go link, even though the app analyses Go correctly. This makes the check look for the link sourcevision really records."
description: "Follow-up to task 5358d11a. `sealedLoadChecks` in packages/desktop/scripts/sealed-runtime.mjs asserts an imports.json edge `main.go → util/util.go` for its Go fixture, but sourcevision records a Go package import as an edge to the package directory: for this fixture `{ from: \"main.go\", to: \"util\", type: \"static\" }` (confirmed with the workspace build and in the packaged app, where `package:mac --arch=arm64 --dir` now fails with \"a Go project analysed in the app has no main.go → util/util.go import edge\" while the Go parse report and the sealed notice are both present). Change the assertion to the edge sourcevision writes (`from === \"main.go\" && to === \"util\"`) and its problem message to match, and update packages/desktop/tests/unit/sealed-runtime.test.ts so its fake run produces that edge and a fake with only a file-level edge (or none) still reports the problem. Change nothing else. Run the desktop typecheck and suite. No changeset."
acceptanceCriteria:
  - "sealedLoadChecks expects the main.go → util edge and names it in its problem message"
  - "The sealed-runtime unit test covers both the passing edge and a missing one"
  - "Desktop typecheck and suite pass"
priority: "high"
tags:
  - "desktop"
---
