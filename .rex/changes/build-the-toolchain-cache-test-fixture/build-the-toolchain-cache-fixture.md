---
id: "3b3aabbe-6695-4dc6-827c-c114259bfdc5"
type: "task"
title: "Build the toolchain-cache fixture archive in-process instead of spawning PATH tar"
slug: "build-the-toolchain-cache-fixture"
shortTitle: "Build the toolchain-cache fixture archive in-process, not via PATH tar"
summary: "Make the lang-runtime toolchain-cache test create its sample archive itself rather than through the system's tar, so it passes on Windows too."
description: "In `packages/lang-runtime/tests/unit/toolchain-cache.test.ts` (around line 32), the `it.each` test builds `fixture.tar.gz` with `spawnSync(\"tar\", [\"-czf\", fixture, \"-C\", source, \"tool\"])`. Replace that with an archive built in-process: write a minimal ustar archive (512-byte headers with correct checksum, a `tool/` dir entry, `tool/bin/` dir entry and `tool/bin/tool` file entry, two zero end blocks) and gzip it with `node:zlib` `gzipSync`. The production `installToolchain` still extracts with `tar` (stripping one component), so the archive must stay a real gzipped tar that GNU tar and bsdtar both read; the existing assertions (extracted `bin/tool` content, marker sha, archive removed, fetch call counts) must stay exactly as strong. Prefer an in-process build over calling `%SystemRoot%\\\\System32\\\\tar.exe` so the fixture step needs no external binary on any platform. Keep the helper local to the test file. Do not touch `build-grammars.mjs`. Add a patch changeset for `@n-dx/lang-runtime` (read `.claude/skills/ndx-release-notes/SKILL.md` first)."
acceptanceCriteria:
  - "The fixture `.tar.gz` is built in-process (no `spawnSync(\"tar\", ...)` or other PATH lookup of `tar` in the test file's fixture code)"
  - "The fixture is a valid gzipped ustar archive that `installToolchain` extracts with system tar, and every existing assertion in the file still holds unchanged"
  - "No test skipped, weakened or deleted and no timeout raised"
  - "`pnpm --filter @n-dx/lang-runtime exec vitest run tests/unit/toolchain-cache.test.ts` passes"
  - "A patch changeset for `@n-dx/lang-runtime` is added"
priority: "medium"
tags:
  - "lang-runtime"
  - "tests"
  - "windows"
---
