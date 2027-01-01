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

### Review modes

`hench.review.mode` is `off`, `self` or `pair`; `.vendor` names the pair reviewer (unset = the other CLI vendor) and `.rounds` (1-3, default 2) bounds fix rounds. Reviewer model: `llm.<vendor>.reviewModel`. Pair needs a CLI on both sides and a reviewer that is not the executor's vendor. The pair reviewer only reports; must-fix findings resume the executor's session (`agent/lifecycle/pair-review-rounds.ts`), lesser findings are captured to the PRD. User docs: `docs/guide/configuration.md`.

Quick review (experimental): `hench.quickReview.enabled` (default false) and `.reviews` (1-5, default 3); a task's saved `run.quickReview` outranks `enabled`, `--quick-review` / `--no-quick-review` outrank both; resolved in `cli/commands/run-settings.ts` beside the review settings, reported by `--resolve` as `resolved.quickReview` (with `skipped` on the API provider) and `quickReview.reviews`. The step runs in `processSuccessfulResult` before the review pass: sequencing in `agent/lifecycle/quick-review-step.ts`, the call in `quick-reviewer-call.ts` (Claude: `QUICK_REVIEW_PROMPT` as `--system-prompt`, message = task + diff), prompt/diff/reply in `agent/analysis/quick-review.ts` (diff flags pinned in `QUICK_REVIEW_GIT_DIFF_ARGS`, names from `--name-status -z`). Must-fix and should-fix findings go to one fresh fix session (`runQuickFixSession` in `cli-loop.ts`; Claude: `QUICK_FIX_TOOLS` only, no shell or MCP; Codex: settled on `turn.completed` via `VendorAdapter.endsTurn`), which never commits and never starts on a tree with pre-run changes outside the PRD or once the checkout moved, both read from the record taken before the run (`readQuickReviewBaseline`), which every later step is held to. A fix that changed files is validated again, then checked by one more tool-free call (`QUICK_CHECK_PROMPT`), shown only the fix's own diff (tracked files its validation rebuilt included, `rebuilt`): pre-fix copies against the tree now (`agent/analysis/file-copies.ts`), never against HEAD. A failed validation or a must-fix check finding resumes the session once, for both together; a second failure saves the fix's diff (`fix.undonePatch`), restores the copies and the index entries a Codex session changed, defers what the fix had fixed and validates once more (`fix.repair`, `fix.checks`, `fix.undone`, `fix.undoneValidation`); a fix that cannot be saved or restored, or whose files cannot be told (`checkoutMoved`, a failed snapshot), is held (`fix.held`, read with `heldQuickFix`), so `finalizeRun` fails the run and hench commits none of its files (a commit a Codex session made stays). Files git ignored before the run or the fix are never the fix's, and none starts while git shows one from before the run; one that is visible (`exposed`, asked before and after validation and after the check) fails validation, and one visible after the undo's validation holds the fix beside `fix.undone`. A failed full gate undoes a standing fix the same way and runs once more (`standingQuickFix` in `finalizeRun`), or, when the review pass changed its files (`laterChange`), prompts as usual and holds it unless a re-run passes. A hold puts the index back to before the fix (`unstageSince`). A stopped run holds a fix whose session did not finish, or that did not pass the gate (without one: its check); `quickFixHoldReason` is the rule. Without a stop, a check that cannot run keeps a finished fix and undoes one whose session did not finish. The commit timer (`hench.commitMsgTimeoutMs`) is paused around the step, and stays paused when the step leaves a fix standing or held: `finalizeRun` decides about that one. `run.quickReview.stage` is saved at each change and removed at the end. The fix's files (`run.quickReview.fix.changedFiles`) join the review repairs in `runRepairFiles` (`shared.ts`) for staging, the gate and `commitReviewRepairs`. Record: `run.quickReview` (`schema/validate.ts`, passthrough), findings in `.hench/reviews/<run-id>-quick.json`, deferred ones listed by `hench review pending` under `q` ids. A finding's `sameAs`, from the fix session's first answer, names the first finding of the same problem; counts and lists go by problem. The spend gate prices reviewers and fix through `currentRunSpendUsd`. Measurements: `docs/analysis/quick-review-trials.md`.

Every run, quick review or not: what git ignored before the agent started (`agent/analysis/ignored-before-run.ts`, one read; `ignored-paths.ts` records the files in each ignored folder up to `IGNORED_WALK_BOUNDS`, so one added there later is the run's; `moved-ignored-files.ts` knows one the run moved, by inode and birth time or by its bytes at the start, or copied unchanged, and tells it from a build's output) is never staged, committed or rolled back by hench. New staging code takes its paths through `stageable`. `finalizeRun` refuses the completion while git shows one (`run.unignored`), and fail-forward then commits nothing.
