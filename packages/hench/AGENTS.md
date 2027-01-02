## hench zone internal governance

Louvain reports hench as a single `hench` zone: 108 TypeScript files under `src/`, cohesion 1.00 / coupling 0.00 as of the 2026-08-24 `ndx analyze --deep` run on `main`. That makes it the **third-largest** production zone, after `web-viewer` (205) and `rex-cli` (170). Earlier revisions of this file called it `hench-agent`, claimed "160+ files, 31 directories", and described it as the second-largest zone in the monorepo — none of which matches the current analysis.

Actual `src/` sub-directories:

| Directory | Role | Barrel `index.ts` |
|-----------|------|:-----------------:|
| `agent/` | Agent loop, lifecycle, tool dispatch, conversation management | ✅ |
| `cli/` | Command handlers, help, output | — |
| `guard/` | Policy limits, rate limiting, audit trail | — |
| `prd/` | PRD integration via `rex-gateway.ts` and `llm-gateway.ts` | ❌ |
| `process/` | Process lifecycle, concurrency management, git checkout identity | ❌ |
| `queue/` | Work queueing | — |
| `quota/` | Token quota retrieval and formatting | — |
| `schema/` | Type definitions and validation | — |
| `store/` | Config and run-record persistence | — |
| `tools/` | Tool implementations (file ops, shell, search) | ❌ |
| `types/` | Shared type declarations | — |
| `validation/` | Input validation | — |

There is no `brief/` directory — task-brief construction lives in `agent/planning/`. Earlier revisions listed `brief/` as a sub-zone.

Rules:
- **Barrels are the target, not the current state.** Only `agent/` has an `index.ts`; `prd/`, `process/`, and `tools/` do not. Adding one is preferred when touching a sub-directory's public surface, but no test enforces it yet.
- Cross-sub-directory imports should flow through barrels where they exist, not reach into internal modules.
- Boundary assertions should be added to hench's test suite before the zone approaches `web-viewer`'s scale. Nothing enforces these boundaries today, so treat them as review guidance rather than guarantees.

### Runs over unsaved files (`--keep-unsaved`)

The rule: a person's file is byte for byte as it was, or the run stops and names it; when that cannot be told, it does not start. `cmdRun` calls `beginKeepUnsaved` (`agent/lifecycle/keep-unsaved-start.ts`) before its first write: record (`process/unsaved-files.ts`), copy (`process/unsaved-copy.ts`, `<git common dir>/ndx/unsaved/<run id>/`, never git objects or refs), what git ignored (`process/unsaved-ignored.ts`; compare through `ignoredOriginals` in `process/unsaved-originals.ts`, never `held` alone), what the unsaved files hold (`process/unsaved-drafts.ts`; compare through `draftOriginals`, for all files in one call), its stash and where every branch stood (`process/unsaved-history.ts`), kept per project folder in `process/unsaved-start.ts`. `finalizeRun` holds the run to it after every commit it tries, through `agent/lifecycle/keep-unsaved-checks.ts`; a new commit there goes through `commitAndSettle` (`process/unsaved-commits.ts`) with the paths it meant to commit and `commitTimeout()` as its timeout, and needs an `afterCommit()` after it. Its callback gives git the options of `handOver`: with them the `pre-commit` wrapper (`guard/git-hooks.ts`) asks this process to look at the index before git makes the commit (`process/unsaved-commit-look.ts`). What later hooks do is put right after: it amends only n-dx's own commit, and while somebody is in the middle of a merge or a conflict (`process/busy-index.ts`) nothing is committed or unstaged. `unstageOwnWork` ends a run without its commit, and leaves a staged version only the index holds; anything that stages for the run calls `rememberStaged` first. `endKeepUnsaved` runs last, and before any `process.exit` in `cmdRun`; the process lock is taken before `beginKeepUnsaved` and given back after it, so `hench unsaved` never deletes the copy of a live run. Signals belong to `process/careful-stop.ts` then: work that must not be cut off goes through `toItsEnd` or `cleaningUp`, and git through `execGitMutation`, which it can stop and wait for; `packages/core/keep-unsaved-stop.js` waits for all of it. `hench unsaved` (`cli/commands/unsaved.ts`) lists the copies, puts files back and deletes one. Ignored files are never copied, because they can hold passwords.

### Review modes

`hench.review.mode` is `off`, `self` or `pair`; `.vendor` names the pair reviewer (unset = the other CLI vendor) and `.rounds` (1-3, default 2) bounds fix rounds. Reviewer model: `llm.<vendor>.reviewModel`. Pair needs a CLI on both sides and a reviewer that is not the executor's vendor. The pair reviewer only reports; must-fix findings resume the executor's session (`agent/lifecycle/pair-review-rounds.ts`), lesser findings are captured to the PRD. User docs: `docs/guide/configuration.md`.

Quick review (experimental): `hench.quickReview.enabled` (default false) and `.reviews` (1-5, default 3), overridden by `--quick-review` / `--no-quick-review`; resolved in `cli/commands/run-settings.ts` beside the review settings, reported under `quickReview` by `--resolve`. The step runs in `processSuccessfulResult` before the review pass: sequencing in `agent/lifecycle/quick-review-step.ts`, the call in `quick-reviewer-call.ts` (Claude: `QUICK_REVIEW_PROMPT` as `--system-prompt`, message = task + diff), prompt/diff/reply in `agent/analysis/quick-review.ts` (diff flags pinned in `QUICK_REVIEW_GIT_DIFF_ARGS`, names from `--name-only -z`). Must-fix and should-fix findings go to one fresh fix session (`runQuickFixSession` in `cli-loop.ts`; Claude: `QUICK_FIX_TOOLS` only, no shell or MCP; Codex: settled on `turn.completed` via `VendorAdapter.endsTurn`), which never commits and never starts on a tree with pre-run changes outside the PRD (`hasPreRunWorkOutsidePrd`). A fix that changed files is validated again, then checked by one more tool-free call (`QUICK_CHECK_PROMPT`), shown only the fix's own diff: pre-fix copies against the tree now (`agent/analysis/file-copies.ts`), never against HEAD. A failed validation or a must-fix check finding resumes the session once, for both together; a second failure saves the fix's diff (`fix.undonePatch`), restores the copies and the index entries a Codex session changed, defers what the fix had fixed and validates once more (`fix.repair`, `fix.checks`, `fix.undone`, `fix.undoneValidation`). A failed full gate undoes a standing fix the same way and runs once more (`undoQuickFix` in `finalizeRun`), unless the review pass changed its files. A check that cannot run keeps the fix. `run.quickReview.stage` is saved at each change and removed at the end. The fix's files (`run.quickReview.fix.changedFiles`) join the review repairs in `runRepairFiles` (`shared.ts`) for staging, the gate and `commitReviewRepairs`. Record: `run.quickReview` (`schema/validate.ts`, passthrough), findings in `.hench/reviews/<run-id>-quick.json`, deferred ones listed by `hench review pending` under `q` ids. The spend gate prices reviewers and fix through `currentRunSpendUsd`.
