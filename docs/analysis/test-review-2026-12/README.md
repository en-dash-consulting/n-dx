# Test review scripts, December 2026

Reference material from the review of n-dx's own test suite that produced the
testing-health plan (draft PR #1172). These are the scripts that measured
coverage, overlap between test files, and which commands the e2e tests run.

They are one-off review tools, not maintained code. Test health A turns the
recorder and the overlap report into supported scripts; until then, read these
for how the numbers were produced.

## What was changed for this copy

The originals held absolute paths to one machine. Here every path comes from
`NDX_AUDIT_OUT` (an output directory), `NDX_AUDIT_DIR` (an in-repo copy of this
folder) or a command-line argument.

- `per-test-provider.mjs` was re-run after the change on the `lang-kit` suite
  and recorded the same 23 test files as the review run.
- `root-config.mjs`, `argv-trace.mjs`, `fetch-who.mjs` and the two shell
  scripts were rewritten and syntax-checked, not re-run.
- `trace-setup.mjs` is a reconstruction; the original was not kept.
- The six analysis scripts are unchanged.

## Running it

From the repository root, after `pnpm install --frozen-lockfile && pnpm build`:

```sh
mkdir -p node_modules/.cache/ndx-audit /tmp/ndx-audit
cp docs/analysis/test-review-2026-12/*.mjs node_modules/.cache/ndx-audit/
export NDX_AUDIT_DIR="$PWD/node_modules/.cache/ndx-audit" NDX_AUDIT_OUT=/tmp/ndx-audit
sh docs/analysis/test-review-2026-12/run-pkgs.sh   # about 25 minutes
sh docs/analysis/test-review-2026-12/run-root.sh   # about 13 minutes
```

The copy under `node_modules/.cache` matters: jsdom workers cannot load a
coverage provider from outside the repository root.

## Files

| File | What it does | Arguments |
|---|---|---|
| `per-test-provider.mjs` | Coverage provider that also writes `per-test.json`: covered lines per source file, per test file | loaded by vitest |
| `root-config.mjs` | Root vitest config with subprocess coverage, the recorder and argv tracing | loaded by vitest |
| `trace-setup.mjs`, `argv-trace.mjs` | Record the argv of every node process a test spawns | loaded by vitest and by `NODE_OPTIONS` |
| `fetch-who.mjs` | Logs and blocks `fetch`, to find which process reaches the network | `NODE_OPTIONS=--import` |
| `run-pkgs.sh`, `run-root.sh` | Run the package suites and the root suites with the above | environment only |
| `analyze.mjs` | Per package: covered and uncovered lines, lines by number of covering test files, test files with no unique line, near-identical pairs. Writes `detail.json` | `<out> <pkg>...` |
| `root-an.mjs` | The same for `packages/core` and `scripts`, split by test tier | `<out> <repo>` |
| `trace-an.mjs` | Which `ndx` commands and flags the e2e tests ran, and which commands none ran | `<out> <repo>` |
| `titles.mjs` | Repeated test titles | `<repo>` |
| `e2e-map.mjs` | Static guess at commands per e2e file. Unreliable; `trace-an.mjs` replaced it | `<repo>` |
| `unit-io.mjs` | Pattern match for unit tests that spawn, bind a port, sleep or read the clock. Approximate | `<repo> <out>` |

## Known limits

- `unit-io.mjs` and `e2e-map.mjs` match text, so their counts are approximate.
- Coverage numbers for the `lang-*` packs are low unless their grammars are
  built; `pnpm build` does not build them.
- The recorder holds one coverage map per test file in memory at a time, but
  `per-test.json` for the web package is large.
