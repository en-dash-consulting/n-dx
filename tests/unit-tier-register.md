# Unit-tier offender register

Unit test files that broke the unit-tier rule when it began to be enforced,
and what each one does. The rule: a test under `tests/unit/` does no I/O and
no network, so it may not spawn a process, listen on a socket, reach a host
that is not loopback, or await a real sleep. Reading and writing files,
temp directories included, is allowed.

**The policy is in [TESTING.md](../TESTING.md#unit-tier-guard).** The guard,
`tests/unit-tier-guard.mjs`, enforces it while the tests run: a file that is not
listed here fails at the call with a message telling its author to move the
test to `tests/integration/`. A sleep fails at the end of the test instead, and
only when the run sees it: a wrapped resolve
(`setTimeout(() => resolve(v), ms)`) in product code or a helper module is
neither the promise's own settle nor in the test file's code, so neither check
detects it.

**Every file listed here runs in a worker of its own.** `tests/vitest-isolation.mjs`
reads this table when vitest starts; there is no other list.

**This register only shrinks.** A listed file that runs every test, passes,
and never does what its row says fails as a stale entry; remove the row. A
`sleeps` row is stale only when the run never waited and the file's own code
writes no wait. `tests/e2e/unit-tier-register-policy.test.js` checks the rows:
the file must exist and be a unit test, the reason must come from the fixed
set, and each `spawns-git` row must carry the note `to move to integration`.
It also runs the code check, which fails a unit test file whose own code
waits above 0 ms on a promise settle (directly, or wrapped as
`setTimeout(() => resolve(v), ms)`) and has no `sleeps` row. Only code
counts: a wait written inside a string, template text, a comment or a
regular expression is not one.

| Reason | Means |
|---|---|
| `spawns-git` | Starts `git`, itself or through a helper. The move to `tests/integration/` is deferred, not waived. |
| `spawns-process` | Starts any other process. |
| `listens` | Listens on a TCP, UDP or IPC socket. |
| `network` | Connects to or fetches a host that is not loopback. |
| `sleeps` | Leaves a timer above 0 ms that settles a promise uncancelled at the end of a test, or its own code writes such a wait. |

**Systems** is `all`, or the comma-separated values of `process.platform`
(`linux`, `darwin`, `win32`) where the row applies. A file whose offending
tests skip on some system names only the systems where they run.

Recorded with `node scripts/unit-tier-register.mjs record`, which runs every
unit tier with the guard recording instead of throwing.

## Register

| File | Reason | Systems | Note |
|---|---|---|---|
| `packages/graview/tests/unit/fit.test.ts` | spawns-git | all | to move to integration |
| `packages/graview/tests/unit/graview-bin.test.ts` | spawns-git | all | to move to integration |
| `packages/graview/tests/unit/snapshot.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/analysis/change-magnitude.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/analysis/escalation.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/analysis/escalation.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/agent/api-auth.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/api-auth.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/agent/atomic-transition.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/atomic-transition.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/agent/batch-chain.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/agent/cli-close-error.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/agent/event-persistence.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/git-changed-files.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/git-changed-files.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/agent/lifecycle/background-wait.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/lifecycle/commit-msg-watcher-watch-failure.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/agent/lifecycle/commit-msg-watcher.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/lifecycle/commit-msg-watcher.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/agent/lifecycle/commit-msg-watcher.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/agent/lifecycle/fail-forward.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/lifecycle/fail-forward.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/agent/lifecycle/pre-run-commit-gate.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/lifecycle/prior-attempt-work.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/lifecycle/rollback-prompt-message.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/agent/lifecycle/stage-run-work.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/lifecycle/stage-run-work.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/agent/lifecycle/uncommitted-work-gate.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/loop.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/loop.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/agent/php-guards-finalize.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/pre-run-gate-own-state.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/review-repairs.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/review-repairs.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/agent/run-diagnosis.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/agent/run-record-loop-position.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/run-record-loop-position.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/agent/run-record-model-provenance.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/run-record-model-provenance.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/agent/session-cache-rename-retry.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/agent/session-decision.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/session-decision.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/agent/shared-lifecycle-log-fallback.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/shared-lifecycle-log-fallback.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/agent/shared-lifecycle.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/shared-lifecycle.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/agent/shared-lifecycle.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/agent/task-failure.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/agent/task-failure.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/agent/vendor-cli-env.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/cli/commands/backfill-commits.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/cli/commands/check-runs.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/cli/commands/check-runs.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/cli/commands/config-local-settings.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/cli/commands/run-settings-auth.test.ts` | spawns-process | win32 |  |
| `packages/hench/tests/unit/cli/commands/show-deleted-task.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/cli/commands/show-diagnostics.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/cli/commands/trust.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/cli/errors.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/guard/git-config-roots.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/guard/git-config-roots.test.ts` | spawns-process | darwin, win32 |  |
| `packages/hench/tests/unit/guard/git-hooks.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/guard/git-hooks.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/guard/guard-integration.test.ts` | spawns-process | win32 |  |
| `packages/hench/tests/unit/guard/ndx-config-paths.test.ts` | spawns-process | win32 |  |
| `packages/hench/tests/unit/guard/sandbox-pre-spawn.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/guard/sandbox-pre-spawn.test.ts` | spawns-process | darwin |  |
| `packages/hench/tests/unit/guard/sandbox-pre-spawn.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/guard/sandbox.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/guard/sandbox.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/guard/validation-git.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/guard/validation-git.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/helpers/cleanup-project-dir.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/helpers/git-fixture-repo.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/process/git-mutation.test.ts` | spawns-process | linux, darwin |  |
| `packages/hench/tests/unit/process/memory-throttle.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/process/run-interrupt.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/process/run-interrupt.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/process/validation-run-host-identity.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/process/validation-slot-dir.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/process/validation-slot-release-retry.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/process/validation-slot.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/queue/run-queue.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/quota/codex-quota-credential-store.test.ts` | spawns-process | win32 |  |
| `packages/hench/tests/unit/store/artifacts.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/store/claude-config.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/store/run-log.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/store/run-log.test.ts` | sleeps | all |  |
| `packages/hench/tests/unit/store/trust.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/tools/dispatch-memory.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/tools/files-edit.test.ts` | spawns-process | win32 |  |
| `packages/hench/tests/unit/tools/files.test.ts` | spawns-process | win32 |  |
| `packages/hench/tests/unit/tools/git.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/tools/git.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/tools/shell.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/tools/shell.test.ts` | sleeps | linux, darwin |  |
| `packages/hench/tests/unit/tools/test-gate-failure-digest.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/tools/test-gate-failure-digest.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/tools/test-runner.test.ts` | spawns-process | all |  |
| `packages/hench/tests/unit/validation/changed-files.test.ts` | spawns-git | all | to move to integration |
| `packages/hench/tests/unit/validation/completion-timeout.test.ts` | spawns-process | linux, darwin |  |
| `packages/lang-runtime/tests/unit/build-grammars.test.ts` | spawns-process | all |  |
| `packages/lang-runtime/tests/unit/toolchain-cache.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/child-env.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/claude-legacy-fields.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/cli-provider-cwd.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/cli-provider-effort.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/cli-provider.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/cli-spawn-routing.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/codex-cli-provider.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/codex-cli-provider.test.ts` | sleeps | all |  |
| `packages/llm-client/tests/unit/codex-cli-usage.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/codex-effort.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/codex-scratch-cleanup.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/config.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/credential-helper.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/credential-routing.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/credentials-cli.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/credentials-cli.test.ts` | spawns-process | win32 |  |
| `packages/llm-client/tests/unit/google-api-provider.test.ts` | sleeps | all |  |
| `packages/llm-client/tests/unit/jev-client.test.ts` | spawns-process | win32 |  |
| `packages/llm-client/tests/unit/llm-config.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/local-config-tracked.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/local-provider-retry.test.ts` | listens | all |  |
| `packages/llm-client/tests/unit/local-provider-streaming.test.ts` | listens | all |  |
| `packages/llm-client/tests/unit/openai-api-provider.test.ts` | sleeps | all |  |
| `packages/llm-client/tests/unit/openai-text-completion.test.ts` | sleeps | all |  |
| `packages/llm-client/tests/unit/process-tree.test.ts` | sleeps | all |  |
| `packages/llm-client/tests/unit/provider-registry-auth.test.ts` | spawns-process | win32 |  |
| `packages/llm-client/tests/unit/repo-command-env.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/repo-trust.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/sandbox.test.ts` | spawns-git | all | to move to integration |
| `packages/llm-client/tests/unit/sandbox.test.ts` | spawns-process | linux, darwin |  |
| `packages/llm-client/tests/unit/system-memory.test.ts` | spawns-process | darwin |  |
| `packages/llm-client/tests/unit/task-model.test.ts` | spawns-process | win32 |  |
| `packages/llm-client/tests/unit/typesafe-required.test.ts` | spawns-process | win32 |  |
| `packages/llm-client/tests/unit/vendor-auth.test.ts` | spawns-process | all |  |
| `packages/llm-client/tests/unit/vendor-cli-path-trust.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/analyze/accept-single-transaction.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/analyze/llm-bridge-cwd.test.ts` | spawns-process | all |  |
| `packages/rex/tests/unit/cli/claim.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/add.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/analyze-guided.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/change-place-pending.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/codeowners.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/fix.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/health-v2.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/log.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/migrate-apply.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/migrate-folder-tree-filenames.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/migrate-to-folder-tree.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/move.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/next-folder-tree.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/next-v2.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/product-change-v2.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/ready.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/recommend.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/remove.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/report.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/smart-add-merge.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/stale-release-plan-v2.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/status.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/tree.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/update-assignee-selection.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/update-v2.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/update.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/validate-epicless.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/validate.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/verify.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/commands/verify.test.ts` | spawns-process | all |  |
| `packages/rex/tests/unit/cli/edit-item.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/get-capabilities-jev.test.ts` | spawns-process | win32 |  |
| `packages/rex/tests/unit/cli/mcp-product-tools.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/mcp-tools-list-snapshot.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/mcp-verify-trust.test.ts` | spawns-process | all |  |
| `packages/rex/tests/unit/cli/mcp.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/cli/run-block-guard.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/core/apply-change.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/core/backup-snapshot-copy-retry.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/core/branch-guard.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/core/change-landing.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/core/generated-home.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/core/verify.test.ts` | spawns-process | all |  |
| `packages/rex/tests/unit/migrations/v1-to-v2/apply.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/migrations/v1-to-v2/code-files.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/recommend/create-from-recommendations.invalid-dag.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/recommend/create-from-recommendations.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/branch-naming.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/change-layer-save-report.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/claims.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/claims.test.ts` | spawns-process | all |  |
| `packages/rex/tests/unit/store/fast-write-equivalence.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/fast-write-equivalence.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/file-adapter-markdown-migration.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/file-adapter.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/file-lock-publication.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/file-lock-stale-contention.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/file-lock.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/folder-tree-store.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/folder-tree-store.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/ndx-layout-save-report.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/prd-aggregation.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/prd-discovery.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/prd-migration.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/prd-model-reader.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/prd-model-transaction.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/prd-model-transaction.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/preserve-modified-by.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/resolve-store.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/self-heal-tag.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/slug-rule-guard.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/stale-save-guard.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/stale-save-guard.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/state-writer.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/store-contract.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/transaction-stamping.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/transaction-stamping.test.ts` | sleeps | all |  |
| `packages/rex/tests/unit/store/tree-meta-preservation.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/v2-store-resolution.test.ts` | spawns-git | all | to move to integration |
| `packages/rex/tests/unit/store/write-path-profile.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/analyze-progress.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/analyzers/branch-work-collector.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/callgraph.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/callgraph.test.ts` | sleeps | all |  |
| `packages/sourcevision/tests/unit/analyzers/claude-client-cwd.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/analyzers/claude-client.test.ts` | spawns-process | win32 |  |
| `packages/sourcevision/tests/unit/analyzers/components.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/csharp-imports.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/imports.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/imports.test.ts` | sleeps | all |  |
| `packages/sourcevision/tests/unit/analyzers/inventory.test.ts` | sleeps | all |  |
| `packages/sourcevision/tests/unit/analyzers/manifest.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/pack-imports.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/repo-identity.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/third-party.test.ts` | sleeps | all |  |
| `packages/sourcevision/tests/unit/analyzers/workspace-aggregate.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/analyzers/workspace-crossing-sources.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/cli/analyze-jev-availability.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/cli/analyze-jev-availability.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/cli/analyze-post-phase-error.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/cli/analyze-stop-handlers.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/cli/analyze-stop-handlers.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/cli/mcp.test.ts` | sleeps | all |  |
| `packages/sourcevision/tests/unit/cli/narration-takeover.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/cli/pack-lock.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/cli/pr-markdown.test.ts` | spawns-git | all | to move to integration |
| `packages/sourcevision/tests/unit/cli/pr-markdown.test.ts` | spawns-process | all |  |
| `packages/sourcevision/tests/unit/util/exec-cli.test.ts` | spawns-process | all |  |
| `packages/web/tests/unit/helpers/manual-dashboard-cleanup.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/helpers/manual-run-watch.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/helpers/manual-work-commits.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/hub/new-project-form.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/hub/new-project-route.test.ts` | listens | all |  |
| `packages/web/tests/unit/hub/oauth-callback.test.ts` | listens | all |  |
| `packages/web/tests/unit/hub/worktree-unregister.test.ts` | spawns-process | darwin |  |
| `packages/web/tests/unit/llm-catalog-probe.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/request-security.test.ts` | listens | all |  |
| `packages/web/tests/unit/request-security.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/server/connections/connection-config.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/connections/connection-credentials.test.ts` | spawns-process | win32 |  |
| `packages/web/tests/unit/server/placement-commit.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/routes-sidecar-spend.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/search-index.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/server/settings-commit.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/sidecar-active-work.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/sidecar-packet-sources.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/sidecar-packet-sources.test.ts` | spawns-process | all |  |
| `packages/web/tests/unit/server/sidecar-spawn-policy.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/tracker/oauth-scopes.test.ts` | spawns-git | all | to move to integration |
| `packages/web/tests/unit/server/ws-health-tracker.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/setup/preact-frame-leak-guard.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/a11y-semantic-html.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/adaptive-optimization.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/agent-prompt.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/analyze-panel.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/area-view.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/axe-audit.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/cli-name-labels.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/command-reference.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/connections-section.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/connections-stored-credentials.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/delivery-panel.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/enrichment-gate-hook-order.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/enrichment-gate.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/home-partial-status.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/home-tune-facts.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/live-bar.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/live-tab.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/merge-graph-view.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/navigation-a11y.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/navigation-model.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/next-steps-panel.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/outcomes-panel.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/placement-mode.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/prd-tree-ghost-rows.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/product-pages.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/project-page-toggle-transitions.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/project-page.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/prune-diff-tree.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/requirements-view.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/robot-wrangler-local.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/robot-wrangler-review.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/robot-wrangler-run-card.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/robot-wrangler-vendor.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/robot-wrangler.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/sidecar-drawer.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/sidecar-place-card.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/sv-capabilities.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/tier3-surfaces.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/tree-event-delegate.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/use-cli-name.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/use-project-status.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/view-label-layout.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/workflow-optimization.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/workflow-sidecar.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/workflow.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/workspace-switcher.test.ts` | sleeps | all |  |
| `packages/web/tests/unit/viewer/workspaces-view.test.ts` | sleeps | all |  |
| `tests/unit/child-lifecycle.test.js` | sleeps | all |  |
| `tests/unit/claude-discovery-hench-migration.test.js` | spawns-git | all | to move to integration |
| `tests/unit/claude-discovery-tracked-local.test.js` | spawns-git | all | to move to integration |
| `tests/unit/claude-discovery-tracked-local.test.js` | spawns-process | all |  |
| `tests/unit/cli-log.test.js` | spawns-process | all |  |
| `tests/unit/color-env-neutralized.test.js` | spawns-process | all |  |
| `tests/unit/core-layout-routing.test.js` | spawns-git | all | to move to integration |
| `tests/unit/export-sanitize.test.js` | spawns-git | all | to move to integration |
| `tests/unit/extension-discovery.test.js` | spawns-process | all |  |
| `tests/unit/extension-dispatch.test.js` | spawns-process | all |  |
| `tests/unit/git-preflight.test.js` | spawns-git | all | to move to integration |
| `tests/unit/hermetic-worker-env.test.js` | spawns-git | all | to move to integration |
| `tests/unit/hidden-child-process.test.js` | spawns-process | all |  |
| `tests/unit/hub-faults.test.js` | listens | all |  |
| `tests/unit/ignored-root-config.test.js` | spawns-process | all |  |
| `tests/unit/init-model-confirmation.test.js` | spawns-process | all |  |
| `tests/unit/local-config-status.test.js` | spawns-process | all |  |
| `tests/unit/mcp-shim-roots.test.js` | sleeps | all |  |
| `tests/unit/migrate-layout.test.js` | spawns-git | all | to move to integration |
| `tests/unit/release-version-script.test.js` | spawns-process | all |  |
| `tests/unit/run-vitest-bind-aware.test.js` | spawns-process | all |  |
| `tests/unit/setup-exit-trace.test.js` | spawns-process | all |  |
| `tests/unit/source-build.test.js` | spawns-process | all |  |
| `tests/unit/source-build.test.js` | sleeps | all |  |
| `tests/unit/web-hub-mode.test.js` | spawns-git | all | to move to integration |
| `tests/unit/web-hub-mode.test.js` | spawns-process | all |  |
| `tests/unit/web-port-occupant.test.js` | spawns-process | all |  |
| `tests/unit/web-port-occupant.test.js` | listens | all |  |
| `tests/unit/web-port-occupant.test.js` | sleeps | all |  |
| `tests/unit/web-stop-permission.test.js` | spawns-process | all |  |
| `tests/unit/web-stop-permission.test.js` | listens | all |  |
| `tests/unit/win-spawn.test.js` | spawns-process | all |  |
