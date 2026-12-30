---
id: "eb57fe7b-6f02-4a7a-bc34-20c230bf8038"
type: "task"
title: "bubblewrap still binds a protected path linked to a masked project path or to a folder that holds a credential"
slug: "bubblewrap-still-binds-a-protected"
shortTitle: "bwrap links to masked paths"
summary: "Stops a sandboxed command on Linux from reading hidden project settings, API keys or a package registry token through a link it planted at a protected path."
description: "planBwrap's escapes() in packages/llm-client/src/sandbox.ts refuses a linked protected path only when its real location is outside every granted root or inside a credential path. Two cases still get through. bwrap resolves a bind's source on the host, so the host's unmasked content is mounted.\n\nHole A: the whole project counts as granted and the project's own masks are ignored. A1: .ndx/rex linked to the project root. A2: .ndx/rex linked to .n-dx.local.json, which holds api keys. A3: .rex linked to .ndx in an ndx-layout project.\nHole B: only \"real path inside a credential\" is checked, never \"credential inside the real path\". With CARGO_HOME set, .ndx/rex linked to ~/.cargo exposes credentials.toml, which is masked only at its real path.\n\nFix: for a path whose real location differs from itself, also refuse it when that location is inside, or contains, any credential path (homeSecretPaths) or any masked project path (maskedProjectPaths), comparing resolved locations. An ordinary, unlinked path must keep its bind: .ndx/rex and .ndx/hench/config.json legitimately sit inside the masked .ndx container, so the rule applies only to links. Keep the granted-root check. Leaving an in-project link unbound loses nothing: inside the sandbox the link still resolves through the masked view.\n\nScope: packages/llm-client/src/sandbox.ts, packages/llm-client/tests/unit/sandbox.test.ts and .changeset/sandbox-bwrap-symlink-binds.md, whose description of the rule must stay accurate. Do not add a second changeset for this unreleased fix. Do not change Seatbelt behaviour. Do not skip, weaken or delete a test or raise a timeout."
acceptanceCriteria:
  - "Unit tests with the injected real-path probe show that .ndx/rex linked to the project root, .ndx/rex linked to .n-dx.local.json, .rex linked to .ndx, and .ndx/rex linked to a granted ~/.cargo are not bound; each fails on the code before this task"
  - "Unit tests show that unlinked .rex, .ndx/rex, .hench/config.json, .ndx/hench/config.json and the git directory and its read-only control files are still bound"
  - "The existing symlink cases still pass, including a link to an unmasked folder inside the project and to a system root staying bound"
  - "A live bubblewrap test, skipped only where no bwrap backend is available, shows a confined child cannot read .n-dx.local.json through .ndx/rex linked to the project root"
  - "The sandbox-bwrap-symlink-binds changeset describes the rule as it now works"
priority: "critical"
tags:
  - "ndx-adversarial-review"
  - "severity:critical"
source: "ndx-adversarial-review"
---
