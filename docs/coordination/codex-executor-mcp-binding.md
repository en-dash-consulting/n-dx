# Worktree MCP binding on #1107

## December 15 reconciliation

**Draft, blocked for handoff.** This branch includes #1104 at `1d0fb2acc`
and #1189 at `3e8c99498` on main `3852591ce`. The executor task
`25270990` is complete here. The mandatory test gate timed out on
`722f0341` despite a distinct live review. Its failed run is preserved.
The resolver still reports an untrusted checkout. No permissions changed.

Codex owns strict launch configuration and reviewer identity. The shared
operation contract and narrow read grant belong to the first two #1189
tasks. Claude owns server enforcement and Hench persistence in the next
two. Integrate those reviewed changes before resuming `722f0341`.
Resolution with `--require-unblocked` reports both the final Claude task
`c4c1b3ff` and change `79595df8` as unfinished. The [startup
contract](codex-hardening-pr1-startup.md) describes the next checks.

Use the shared fixture once for installed-client acceptance in `5d599339`.
Compare both vendors and preserve the Git claim visibility exception.
Independent reviewers report findings with scoped reads. Hench persists
eligible findings. Self-repair retains only authorized executor rights.
Native file and shell policy belongs to slot 2.

Local verification used Node 22.23.5. Both package builds and Hench
typecheck passed. The changed Hench suites plus adapter and schema checks
passed 395 tests with one Windows-only skip. The disposable Codex
`0.178.0-alpha.5` fixture passed 11 tests. The llm-client suite passed 33
and the seven root suites passed 606, including required startup checks.
Rex validation matched the pre-edit baseline. The duplicate bind-aware
launcher and test are left to #1186. These checks do not clear the failed
Hench gate or supply account-backed MCP acceptance evidence.

## Historical executor checkpoint for 25270990

**PR 1 remains blocked for handoff.** The December 14 assisted executor
repair targets main `3901c045b` through PR 0 `51f24949c`. Historical failures
below are retained. The old browser trust setting was absent on this Mac.
A nonempty value still refuses. The owner authorized live work only when
the saved models and controls are admitted. No trust or login changes.

The macOS Desktop CLI `0.178.0-alpha.5` passed all 11 disposable native
tests in `codex-worktree-mcp.test.ts` via `NDX_TEST_CODEX_BINARY`. Its
local Responses fixture exercised fresh, resumed, forked and retry launches.
Only the positive control (isolation removed) started the three foreign
servers. It counts unique names because this CLI retries short-lived servers.
Separate real stdio checks hashed PRD files and verified only the assigned
checkout changed. Neither test uses a live account. Both the isolated home
and current Desktop configuration passed read-only admission.

Known Desktop preferences and the exact Computer Use turn notification
are omitted from isolated exec. Boolean `features.js_repl` survives even
when absent in the normalized view. Unknown settings still refuse.
The test launcher now forwards its computed socket exclusions. Both bind
outcomes pass in a simulated test. Scoped checks passed in Hench (194,
one Windows-only skip), llm-client (33), and startup and architecture (523).
The change to the test launcher selects every suite in the affected gate.
Scoped checks do not establish a full gate pass.

## Reviewer preparation on December 14

Hench passes the same run-owned binding to self and pair reviewers, including
Codex after a Claude executor. Missing launchers fail before the work starts.
The review launch and no-report continuation both recheck the binding. A
missing binding gates mandatory review. The two scripted integration suites
`codex-retry-review` and `pair-review` reproduced eight failures before
the repair and passed all 54 tests afterward. Hench build and typecheck,
the 11 native fixtures and 525 startup, architecture and harness checks passed.
A scripted review is insufficient to establish distinct live session identity.

## Reviewer identity enforcement — December 14, run dcd53ca4

Task `722f0341-7454-4ac9-bd16-cf97cd090e24` started from
`c70a73d8e6e62ed8a4f4132b41f1f2ac899c2f1f`, after the assisted reviewer
preparation. The PR comparison base is `51f24949c`. A fresh launch previously
accepted a report even when Codex returned the executor's thread ID or omitted
the thread ID. Without a report, the reused ID could also resume the executor.
Four focused assertions reproduced these failures, including the missing
persisted reviewer identity.

Fresh Codex review now requires a nonempty reported thread ID different from
the executor before report acceptance or continuation. Successful review stores
that ID in `run.review.sessionId` beside its report path. Existing same-model
self-review resume behavior remains supported and checks the expected ID.
Missing or reused fresh identities fail required review without another spawn.

Scripted fixtures cover retried and forked executor history, distinct reviewer
launch, reviewer-only no-report continuation, pair re-review binding, refusal
of a missing or sibling-directed continuation binding, and binding loss during
the pair executor's fix. The stored reviewer ID survives save/load. These are
protocol and MCP routing regressions, not native tool-policy enforcement or
proof of actual sibling claims/log mutations.

Validation for this invocation:

- Baseline reviewer suites: 54 passed. Focused red assertions: 4 failed before
  the repair. Six reviewer/recovery/store/schema files: 85 passed afterward.
- Final pair-review and run-review-roundtrip selection: 18 passed, including
  the added re-review refusal and persisted identity assertion.
- MCP binding, configuration admission and config-writer unit selection:
  83 passed, including unsupported configuration refusal.
- Hench build and typecheck passed. Required `cli-dev` and `scheduler-startup`,
  architecture/domain isolation and changeset policy: 248 passed.
- `git diff --check` passed.

### Live review and mandatory gate

Hench run `dcd53ca4-6f2c-4564-8bc7-995d808f6d3a` used the saved CLI
settings on the macOS Desktop binary `0.178.0-alpha.5`. The executor
`01a275fe-5b90-7650-90d9-f72b06cb88b3` ran `gpt-6-astra`. The reviewer
`01a27602-76b8-75a3-90a3-2a9777bea70b` ran `gpt-6.2-astra` in a fresh
session. Both rollout records identify this task and checkout. The local
report is `.hench/reviews/dcd53ca4-6f2c-4564-8bc7-995d808f6d3a.json`.
It marks four high-priority findings fixed. Fresh reviewers now refuse
missing executor identity, an earlier cold-retry thread, the orientation
parent and whitespace-only reviewer IDs. The reviewer verified 108 Hench
tests, 241 root checks and typecheck. Hench was rebuilt before gate execution.

**Failed gate.** The untrusted checkout selected `npm run test`. It queued
for 45 minutes, then hit the 30-minute execution limit in the root suite.
The same `git ls-files --error-unmatch .agents/skills/ndx-graview/SKILL.md`
returned 0 on the host and 128 in Hench's tool sandbox. Git could not resolve
the linked worktree's external Git directory. Loopback fixtures also timed
out. The executor could not lock the shared Git index. Outer Hench committed
the review repairs in `c12479e56`. This checkpoint keeps the remaining
pair tests, release note and failed-run state together. No gate waiver.

The host rerun covered the 25 affected root files and five startup, architecture
and harness files. A local Rex shortcut triggered an npm update check. Direct
standalone dispatch repaired all five static-command failures. The final
selection had 1,343 passes, one skip and one failure expecting an untracked
`.env` on a host whose global Git ignore excludes it. Git preflight passed
44 of 44 separately. The final scoped Hench selection passed 214 with one
Windows-only skip. All 11 disposable native probes passed. Rex validation
matched the PR 0 baseline, warnings included.

Live Rex and SourceVision reads required approval and were refused by the
noninteractive session. The checked-in v2 task supplied the review criteria.
Neither the successful disposable fixture nor the session IDs prove live
two-worktree reads, claims, writes and log isolation. Keep the reviewer
task pending, the proof task blocked and PR 1 in draft. Resolve confined
validation and the MCP approval contract before retrying. Preserve trust,
credentials, policy, saved models and gates.

## Runtime interface

`prepareAgentMcpConfig` writes the existing run-owned JSON document. Codex passes
the canonical project root and refuses a missing/foreign launcher instead of
inheriting registrations. `VendorSpawnOptions.mcpConfigPath` becomes
`SpawnConfig.codexMcpBinding` in the Codex adapter. `spawnWithAdapter` applies the
binding after private scratch configuration, on fresh, resume, fork and retry.
Orientation carries the binding with both servers disabled, preserving its
read-only MCP posture. The first native check precedes the PRD status transition.

`bindCodexMcp` validates the file against the executing installation and actual
canonical spawn cwd. It reads the original native configuration with layers and
the separate `configRequirements/read` RPC, then admits only a bounded projection
for `exec --ignore-user-config --strict-config`. App-server does not accept the
ignore flag: the inspection is not presented as verification of ignored exec.
The original HOME/CODEX_HOME and selected binary remain unchanged. No credentials
are copied, logged or put into argv. Model flags, supported selected provider,
login storage/forced login/workspace and confinement settings survive admission.
Apps, plugins and shell snapshots are disabled. Only run-owned Rex/SourceVision
commands, arguments and canonical cwd are supplied. Native table merging cannot
bring back names from ignored user/project configuration after admission.

Admission requires native version `0.167.0-alpha.3.2` or `0.178.0-alpha.5`, explicit own
`requirements: null`, and known layer metadata. Empty system placeholders are
distinct from nonempty managed defaults. Nonempty system/default layers, MDM,
enterprise/legacy managed sources, unknown/missing metadata, profiles, hooks and
unprojectable settings refuse before executor spawn. Built-in login and a narrow
Responses-provider subset with environment-backed auth are admitted; unknown
provider fields/helpers/static credentials refuse without evaluation or fallback.
Active project settings beyond MCP registrations also refuse. This is bounded
support, not a claim of arbitrary native/organizational configuration support.

The run-owned file is re-read after admission; missing or modified files are not
repaired silently. Exec consumes the admitted in-memory commands. The shared
`readCodexEffectiveConfig` reader retains its existing config-only behavior for
private-temp callers; `includeLayersAndRequirements: true` returns the envelope
only after both RPCs succeed. It never starts a model thread.

## Evidence and limits

The observations below predate the constrained-exec repair unless explicitly
identified as run `36892404`. Historical failures remain failures.

On 2026-11-24, the selected macOS `codex-cli 0.167.0-alpha.3.2` passed
`tests/integration/codex-worktree-mcp.test.ts` with
`NDX_TEST_CODEX_BINARY` set to the selected executable. The three cases use the
production adapter and binding with fresh/resume/fork arguments, real native
`config/read`, and actual Rex/SourceVision stdio servers. Each creates an anchor
and two Git worktrees with distinct task and analysis sentinels. The disposable
operator config points Rex at the anchor, SourceVision at the sibling, and
declares an unrelated server. Model/provider pins survive; unrelated MCP is off.
PRD intent/state SHA-256 comparisons show only the assigned backend changes.
The assigned execution log receives the probe entry; operator config is unchanged.

These are native configuration and direct MCP observations, **not** model-driven
Codex execution, account, reviewer or native filesystem confinement evidence.
The native suite is opt-in and skips without the explicit binary pin. Loopback
listening is denied with EPERM in this owner session, so a local Responses
fixture cannot provide model-driven execution evidence here. No real auth was
read or copied into these fixtures. Shared Git claims metadata is outside the
PRD hashes; these probes do not claim a task.

Deterministic executor loop regressions cover fresh/batch resume/warm-parent
fork/transient retry, disappearance after orientation, binding corruption before
retry and a missing launcher before task status writes. Existing Claude pinning
and reviewer fixtures remain regression coverage, not reviewer isolation proof.

PR 2 can consume the binding annotation without replacing native policy. PR 3
must include the effective binding in its session identity work. Neither may
treat MCP routing as a shell/read-path boundary. The outer run still owns the
affected test gate, mandatory distinct review and atomic task completion.

## Owner-session validation and handoff blocker

- `pnpm --filter @n-dx/llm-client typecheck` and `pnpm --filter @n-dx/hench typecheck`: passed. Both changed packages built successfully.
- llm-client `tests/unit/codex-scratch-env.test.ts`: 26 passed.
- Hench executor/native selection (9 files): 109 passed, including all 3 opt-in native cases. Additional shared lifecycle/adapter/Claude regression selection: 225 passed (overlapping coverage).
- Config writer, binding and Claude pinning selection after file-permission hardening: 36 passed.
- Root `cli-dev`, `scheduler-startup`, `architecture-policy`, `domain-isolation` and `changeset-body-policy`: 242 passed. `git diff --check`: passed.

The executor's native sandbox refused `git add` when Git attempted to create
the linked worktree's shared index lock. The host Hench process later committed
ten files containing review repairs as `f3e6d690ac3bf1b158a79babc389c2bf90e38c16`.
The owner preserves the remaining work with the task still failing; no atomic
successful-completion commit or completed acceptance is claimed.

The exact-pinned fresh reviewer was a different actual session:

| Role | Model | Session |
| --- | --- | --- |
| Executor | `gpt-6-astra` | `01a21031-319a-7132-a752-7ab1426dace1` |
| Reviewer | `gpt-6.2-astra` | `01a21044-833b-70c3-a47d-1e797d77fe1b` |

Both transcript metadata records name the assigned canonical checkout and CLI
`0.167.0-alpha.3.2`. The review was fresh, not resumed from the executor.
Only nonsecret metadata is published. The [review record](codex-hardening-pr1-review.json)
preserves every finding and disposition: six must-fixes repaired, one medium
should-fix still open. Repairs cover redirected state directories, plugin MCP
exclusion, cancellation and three fixture defects. Post-repair checks passed
309 Hench, 26 shared-reader and 242 root startup/policy tests. Both changed
packages built and typechecked; dependency drift and whitespace checks passed.

The open finding is a concurrent native settings save between the final
`config/read` reply and `exec` loading configuration. A newly added MCP server
was not enumerated and therefore has no disabling override. Native probes
confirmed that table overrides merge rather than form an allowlist. A native
allowlist or a launch sharing the verified configuration snapshot is still
needed. The finding is recorded on the existing executor task through supported
Rex operations; no new task or silent deferral is used.

The declared affected gate selected 16 suites and ran for 504.8 seconds. Its root
suite reported failures, including inaccessible shared Git metadata, a missing
gateway contract inventory entry and missing baseline Graview build output. The
owner interrupted at this blocker; 15 selected suites did not run, and the
automatic root rerun did not start. This is a failed/interrupted gate, not a
pass. A host-side source-file diagnostic passed all three tests that failed to
initialize inside the gate. The owned gateway inventory was repaired, baseline
Graview was built, and all 340 cross-package contract tests then passed. Other
root failures were not exhaustively classified or repaired outside this scope.
No guard, trust, authentication or confinement setting was weakened.

Native MCP calls from the executor and reviewer required approval under their
`never` approval policy. Direct stdio calls verified the assigned workspace
before any supported PRD mutation. The stopped run's existing task is failing;
saved settings, criteria and dependency IDs were checked unchanged after the
handoff update. The claims registry contains zero claims for that task.

Full model-driven fresh/resume/fork/retry/self-review/pair-review proof, negative
sibling claims/log attribution, and its retained before/after hash evidence are
still open. Work units `722f0341-7454-4ac9-bd16-cf97cd090e24` and
`5d599339-5a76-42db-a124-5d816c4161b8` remain pending and blocked by the earlier
unit. PRs 2 and 3 must not assume this provisional interface is complete. The
owner made no restack, merge or successor dispatch. CI is reported separately
on the draft PR.

## Bounded continuation cf8abe6a — native race still reproduced

Starting HEAD: `5328b05ea` (the exact assigned predecessor is already integrated
by `31311c75c8261a70ab4211c00ef4a28d8fa45cf6`). No production fix or successful
completion is claimed by this continuation. The six earlier repairs remain
untouched; reviewer and model-driven proof work remain separate and open.

The selected macOS CLI again reports `0.167.0-alpha.3.2`. The new regression in
`packages/hench/tests/integration/codex-worktree-mcp.test.ts` calls the production
adapter and `bindCodexMcp`, then adds a previously absent registration to a
disposable operator config **after binding returns**. Native `config/read` with
the returned executor arguments still enables that registration. Fresh, resume
and fork cases all fail the exact enabled-server-set assertion. No model,
authentication, unrelated MCP process or actual executor was started by this
probe; it demonstrates the configuration race, not model-side tool use.

Three additional disposable native probes retained the foreign registration:

- A complete `mcp_servers` table override containing only the intended server.
- `mcp_servers=false` followed by dotted intended-server overrides.
- `mcp_servers=[]` followed by a complete intended-server table override.

All three retained the disposable operator model pin. Neither a table override
nor a scalar/array reset followed by a table creates a native allowlist on this
binary. Repeating preflight reads cannot close the remaining interval. The
selected CLI's help and generated thread start/resume/fork protocol schema did
not establish a supported exact-set launch mechanism. No replacement binary,
user-config suppression, credential copy, managed-policy override or trust change
was introduced to make the regression pass.

Checks in this continuation (temporary files confined to `.local_testing/`):

```sh
node scripts/check-dependency-drift.mjs
TMPDIR="$PWD/.local_testing/pr1-race-tmp" pnpm --filter @n-dx/hench exec vitest run tests/unit/agent/codex-mcp-binding.test.ts
TMPDIR="$PWD/.local_testing/pr1-race-tmp" NDX_TEST_CODEX_BINARY=<selected-binary> pnpm --filter @n-dx/hench exec vitest run tests/integration/codex-worktree-mcp.test.ts --testNamePattern 'excludes registrations added'
pnpm --filter @n-dx/hench typecheck
TMPDIR="$PWD/.local_testing/pr1-race-tmp" node_modules/.bin/vitest run tests/e2e/cli-dev.test.js tests/integration/scheduler-startup.test.js
git diff --check
```

Dependency drift, typechecking and whitespace passed. Existing binding unit tests
passed 15/15; required startup tests passed 14/14. The new native regression is
**red: 3 failed**, with the three existing native mutation cases unselected.
There is no changed production package to rebuild. The affected gate and fresh
distinct review have not run for this continuation; the known failing regression
is not a passing implementation or a substitute for either requirement.

Owned uncommitted paths are this evidence file and the native regression file.
No commit is attempted with a known failing regression. Rex `get_item` and
`get_capabilities` both refused because approval is required and the policy is
`never`; checkout-local intent supplied context, not successful MCP evidence.
No direct PRD edit or alternate mutation route was used. Outer Hench/coordinator
must retain the executor task as failing and record this continuation's blocker.
Resolving the race still requires an exact-set native launch mechanism or a
verified configuration snapshot consumed by execution that preserves native
authentication and managed restrictions. No safe implementation of that mechanism
was established here. Overall disposition remains **BLOCKED**.

### Outer run outcome and continuation checkpoint

Run `cf8abe6a-abe5-426c-84bf-1bb182ea1799` ended failed after its required fresh
`gpt-6.2-astra` review. The reviewer did not resume the executor, found no new
defect in the characterization edits, and explicitly retained the unresolved
executor acceptance blocker. Its "out-of-scope" verdict refers to this narrow
invocation base, not PR ownership: the race remains owned by executor task
`25270990-b5b0-413c-9719-6f70e9c3d38f` and is not accepted or deferred.

The enabled affected gate selected sixteen suites. Root was attempted and failed
on external shared-Git metadata access and confined package operations; fifteen
suites remained unrun. After repeated timeouts the coordinator authorized a
graceful interruption; a queued root retry also failed/interrupted. The recorded
gate is **failed**, not a pass. No source fix, completed task, model-driven
isolation proof or full-owned-diff passing gate is claimed.

Separate bounded coordinator research subsequently found a viable **fresh-exec
candidate**, so the earlier absence of an identified primitive is not a blanket
unsupported conclusion. On the same selected native binary,
`exec --ignore-user-config` excluded operator and positively verified trusted
project MCP servers, including registrations added after inspection; a control
without that flag started all foreign registrations. Explicit synthetic
provider/model settings were retained. This is local scripted-provider evidence,
not actual-account, managed-policy, resume or fork evidence. Ordinary app-server
rejects that flag and cannot certify the exact ignored exec configuration.

The coordinator authorized one bounded implementation continuation in an
independent local clone at this checkpoint so Git metadata remains inside the
same native project boundary. Native confinement stays unchanged. Admission
must preserve original HOME/CODEX_HOME/auth, exact model/provider pins and
provable organizational restrictions, and specifically refuse unknown mechanisms.
Managed requirements require the separate `configRequirements/read` response
with an explicit own `requirements` field; absence/error is unknown, not an
unmanaged result. Full lifecycle and model-driven evidence remain required.

## Bounded implementation 36892404 — constrained exec, host validation outstanding

Starting/current HEAD: `9e4a8db3aeadb63e63c17b28e373a0e1ca6cf0a3`, branch
`codex/codex-hardening-pr1`. Integrated predecessor remains
`2b1cd99bc11d3058c86ef5fc43f2d27266164ab0`. Only executor task `25270990` was
implemented. No reviewer/evidence task, real login, global config, repository
trust, provider/model pin, saved gate or historical failure record was changed.

The failure diagnosis is unchanged: per-name disabling cannot exclude a name
added after inspection. This implementation takes the authorized different
approach described in Runtime interface above. The previous unsafe native-result
unit assertions are replaced by admission and transport-reset assertions because
ignored exec no longer consumes the inspected registrations. Cancellation,
run-file replacement and the existing six repairs retain regression coverage.

Validation in the confined executor:

- Dependency drift check and settings-only resolution passed; original executor
  `gpt-6-astra`, required `gpt-6.2-astra` self-review, reviewOptional=false and
  skipTestGate=false remain. Existing policy/trust warnings remain visible.
- Both changed packages built and typechecked. Shared native-reader tests:
  31 passed, including separate requirements RPC/error/absence handling.
- Eleven scoped Hench files: 258 passed. They cover admission, binding/writer,
  adapter/helper, fresh/resume/fork/retry, scratch cleanup, self-heal and existing
  Claude-executor/Codex pair-review behavior. Pair tests initially inherited the
  repository ESM package scope from the checkout-local TMPDIR; an ignored
  CommonJS package marker in that temporary root restores ordinary OS-temp
  semantics without changing product code or weakening the tests.
- Required startup plus architecture/domain/changeset policy: 242 passed.
- Selected actual CLI, native config plus direct stdio MCP: three passed,
  including assigned sentinels, original operator config unchanged and only
  assigned PRD intent/state hashes changed. These are not actual exec evidence.
- Actual native exec race cases for fresh/resume/fork/retry: four failed at
  loopback listener setup with `listen EPERM`, before exec. They were not made
  expected failures or skipped to obtain green. The fixture uses a local scripted
  Responses provider and actual production adapter/binding argv; its fresh
  control without the ignore flag must start all three foreign registrations,
  including both trusted-project names. Retry exercises the native continuation
  launch shape; automatic retry dispatch has separate deterministic coverage.
  Host execution of these tests remains required, not a claimed pass.
- Whitespace check passed. The whole-PR affected selection against the exact
  predecessor is now `root,graview,hench,llm-client,rex,sourcevision,web` (list
  only). No new affected-gate or mandatory distinct-review pass is claimed;
  outer Hench retains both responsibilities and their original settings.

`git add` of the twelve owned paths failed with `Unable to create .../.git/index.lock:
Operation not permitted`. No commit was created and no Git bypass was attempted.
The initial `.rex/changes/isolate-codex-executor-and-reviewer/state.yaml` edit was
already present at launch and was neither edited nor staged by this executor.
Rex MCP capability inspection was approval-blocked; local intent and settings
resolution supplied context, not model-side MCP proof. Outer Hench/coordinator
must keep completion open and own supported status/log/atomic commit operations.

Exact host validation commands, owned paths and the required final-trailer commit
message are in ignored `.local_testing/PR1-EXECUTOR-HANDOFF.md` and
`.local_testing/pr1-executor-commit-message.txt`. No PR was published or later
work dispatched. CI was not queried; no CI pass is claimed. **BLOCKED.**

### Post-review host evidence and actual-settings refusal

Required fresh distinct `gpt-6.2-astra` review for run
`36892404-a0d4-4e86-889d-c669957dc4e4` fixed three must-fixes: operator-modifiable
system sources, duplicate `--strict-config`, and cancellation returning incomplete
requirements metadata. The authority helper uses the existing gateway process
primitive; architecture policy passes. A post-authority abort check remains before
binding arguments return. Both changed packages built and typechecked; scoped
review checks passed 87 Hench, 32 native-reader and 244 root tests. Hench preserved
the repairs in `a1644dc6485fd14d118dd67b19b6137e4b1ca399` with task trailers.

The coordinator's stable host rerun passed **all 11 native fixture cases** in
12.83 seconds. Source and native-reader hashes matched before and after. This
replaces the listener gap for those cases, including fresh/resume/fork/retry,
nonvacuous foreign-registration control, built-in provider/policy checks and
managed refusal. It is selected native CLI plus local scripted-provider/direct
MCP evidence; it does not complete the separate actual-model reviewer/proof work.
The historical four duplicate-flag failures and confined listener failures remain
failed evidence, not reclassified passes.

The enabled per-invocation affected gate failed: root-policy passed; root-drift
and six package commands failed/retried under confinement on native-config and
Corepack-cache access, plus an effects-manifest setup timeout. No full-owned-diff
passing gate is claimed. The separate whole-PR host gate remains required against
exact predecessor `2b1cd99bc11d3058c86ef5fc43f2d27266164ab0`.

A read-only preflight with the actual selected production configuration and
literal executor model refused the explicit user-layer top-level `desktop`
setting. Only that field name and layer type were inspected for diagnosis; no
values, configuration, arguments or credentials were exposed or persisted, and no
model request or user-config edit occurred. The supported Desktop-only contract
is being evaluated for bounded compatibility remediation; the task remains
failing until the actual configured path is admitted without substitution and
the required review and validation succeed. Reviewer/proof tasks remain pending.

## Historical blocked checkpoint — no authorized live continuation

The actual selected configuration also contains a nonempty string at
`shell_environment_policy.set.NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S`. Both the
startup and fully compiled-policy metadata probes reject that same user-layer
entry. It is neither a private-temp mismatch nor a known compiler credential
mask. The authoritative interpretation, syntax, confidentiality and exact
non-argv preservation mechanism remain unproven. This trust allowlist was not
omitted, defaulted, normalized or forwarded, and real user/auth/global settings
were not changed. Only field names and type/equality predicates were recorded;
no setting values or raw configuration were exposed or persisted.

Two narrowly authorized generated-runtime probes were discarded through
unconditional canonical builds. The original source SHA-256 remains
`2e07d95ec0becb553a31098299c46a6ce0f375043e972607b4a968c828718670` and the rebuilt
generated module SHA-256 is again
`1623176504541f4084384075ede4d9296a359296dbfa6b3258ef9359a3eb2174`.
No model/task invocation occurred after run `36892404`. **Canonical desktop-only
omission, Boolean preservation of the selected native retired `js_repl` switch,
and the proposed bind-aware test-harness repairs remain unimplemented.** An
ignored, approved gate-only hermetic-home/public-pnpm fixture is prepared but has
not run as an automatic task gate; it adds no manual exclusions or guard changes.

Host validation remains explicitly separated:

- The stable native fixture passed all 11 selected-CLI scripted-provider/direct
  MCP cases. Actual model-driven reviewer/two-worktree acceptance is still open.
- The whole-PR host command initially failed: root 5,287, Graview 102, Hench 6,271,
  llm-client 2,988, Rex 7,326 and web 5,926 tests passed; Sourcevision had one
  failure caused by the missing generated PHP grammar.
- The documented SHA-pinned PHP grammar build repaired that tooling prerequisite.
  The failed credentials suite passed 3/3; the complete Sourcevision host rerun
  then passed 3,606 tests with 32 skipped. This validates the combined selected
  host suite set, not a new single passing whole-PR command. Historical failures
  and skips are retained as such.
- The last automatic confined Hench gate remains failed. Its real-config/cache
  dependency and bind-aware environment defects were diagnosed; they were not
  hidden or bypassed. Required startup tests passed in the full host root suite.

Hench exposes only read-only `review pending` inspection; there is no supported
re-review continuation command. Its gate-only retry reaches the same failing
admission first. The clean stable tooling runner was inspected but not launched:
it lacks the new closed-world Codex MCP admission. No internal review function
was invoked outside orchestration and no model/auth/provider substitute was used.

Executor task `25270990-b5b0-413c-9719-6f70e9c3d38f` remains failing; reviewer and
proof tasks remain pending. No successor is authorized. The compact committed
evidence is `codex-hardening-pr1-blocked-checkpoint.json`; exact final head and
owner-local raw evidence locations are in the external owner handoff. **BLOCKED.**
