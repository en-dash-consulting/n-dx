/**
 * The sourcevision eval gate makes real LLM calls and is documented to run only
 * via `pnpm gauntlet:evals` (it is also excluded from `pnpm gauntlet`). Every
 * root run leaves it out with this pattern: the bind-aware runner
 * (scripts/run-vitest-bind-aware.mjs, profile "root"), the hostile profile
 * (scripts/hostile-profile.mjs) and tests/e2e/root-shards.test.js, which lists
 * the shards as the runner does.
 *
 * The pattern must be a glob — vitest's `--exclude` matches globs against
 * absolute paths, so a bare relative path (no `**` prefix) silently fails to
 * match and the suite runs anyway.
 */
export const EVALS_EXCLUDE = "**/sourcevision-evals/evals.test.js";
