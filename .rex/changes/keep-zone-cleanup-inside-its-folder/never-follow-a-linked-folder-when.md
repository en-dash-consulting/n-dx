---
id: "da4c4694-3ce7-45c4-9051-4ed380f8963b"
type: "task"
title: "Never follow a linked folder when pruning or writing zone output"
slug: "never-follow-a-linked-folder-when"
summary: "If someone's analysis folder contains a link to another folder, a scan could delete files in that other folder. After this, a scan leaves linked folders alone and says so."
description: "packages/sourcevision/src/analyzers/zone-output.ts. pruneZoneLevel checks each entry with `withFileTypes`, so a linked zone folder is skipped, but it then builds `join(folder, \"zones\")` and calls itself. The next call uses existsSync and readdirSync, which follow links, so a `zones` child that is a symlink or a Windows junction is walked and every directory in its target is removed as stale. Reproduced: `zones/a/zones` linked to an unrelated directory, a zone `a` with sub-zone `a/b`; the unrelated directory's contents were deleted. emitSingleZoneOutput has the same problem for writes: mkdirSync and writeFileSync go through a linked folder.\n\nDo:\n- Before reading, deleting in or writing into a directory at any level, check it with lstatSync. This covers the `zones` directory itself, each zone folder and each nested `zones` folder. One small helper, used by both the prune and the emit.\n- A link is refused: nothing behind it is read, deleted or written, and the link itself stays. Skip that part of the output, carry on with the rest of the analysis, and warn once per link with its path, the way analyze already reports warnings.\n- `.sourcevision` itself being a link is allowed: every other output goes through it too, and the user chose it. Only what is under it is checked.\n- lstatSync throws on a missing path; missing stays a normal case.\n\nTests, in packages/sourcevision/tests/unit/analyzers/zone-output.test.ts, in temporary directories: a linked nested `zones` folder with sub-zones; one without sub-zones; a linked `zones` root; a linked zone folder. Each checks that a file in the separate target directory is still there and unchanged, that nothing was added there, that the link remains, and that sibling zones are still pruned and written. Use the \"junction\" type for directory links so the tests run on Windows without extra rights.\n\nUpdate .changeset/prune-stale-zone-folders.md, which this branch added, with one sentence; do not add a second changeset."
acceptanceCriteria:
  - "Pruning never reads or deletes anything behind a linked folder, at the zones root, a zone folder or a nested zones folder"
  - "Writing zone output never creates or changes a file behind a linked folder at any of those levels"
  - "The analysis finishes and warns with the path of each linked folder it skipped"
  - "Tests with a separate target directory cover each level and fail on the old code"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
