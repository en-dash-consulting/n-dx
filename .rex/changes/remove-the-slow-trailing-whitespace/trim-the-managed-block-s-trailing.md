---
id: "5a33749b-d0df-4057-b1f8-61b42688c8e5"
type: "task"
title: "Trim the managed block's trailing whitespace without a regex"
slug: "trim-the-managed-block-s-trailing"
description: "In packages/core/assistant-assets.js, wrapManagedBlock builds `${MANAGED_BLOCK_BEGIN}\\n${body.replace(/\\s*$/, \"\\n\")}${MANAGED_BLOCK_END}`. Replace the regex with String.prototype.trimEnd() (or an equivalent linear scan) so the body still ends in exactly one newline before the end marker. Search packages/core for any other `/\\s*$/` or `/\\s+$/` replace on text init writes and fix it the same way. Add a unit test that wraps a body with a very long run of spaces (for example 100,000) and asserts both the exact output and that it completes quickly, and keep the existing managed-block tests passing. Do not change the managed-block markers or the splice logic. Add a patch changeset for @n-dx/core."
acceptanceCriteria:
  - "wrapManagedBlock no longer uses a regex to trim trailing whitespace"
  - "A test wraps a body with 100,000 trailing spaces and gets the same output as before, quickly"
  - "The existing managed-block and init tests pass unchanged"
priority: "high"
source: "ndx-capture"
---
