# Codex hardening follow-up coordinator

## Baseline and scope

On 2026-12-04 the user chose to keep main's completed work when
[PR 0 #1104](https://github.com/en-dash-consulting/n-dx/pull/1104) was restacked
on `7e6097a3c`. On 2026-12-15 the planning stack incorporates main
`3852591ce` through [#1189](https://github.com/en-dash-consulting/n-dx/pull/1189). The
nine parity changes and catalog follow-up `55f8ac69` remain closed.
The November validation JSON is historical.
The separate per-command vendor selection request `c3afd658` is outside
the ordered stack.

Users bring personal or company-provided Claude/Codex access. Preserve their
authentication, explicit model/provider/binary selections and organizational
restrictions. Ordinary CLI use needs no separate API account/key. New billing or
accounts, general API-model expansion, new OS-keystore backends and direct API
adversarial review are excluded. A blocked criterion remains open until proven or
the user explicitly narrows the scope.

Use the current checkout's Rex v2 change layer. Verify the canonical
project root with `get_capabilities` before writing. Keep one writer per
checkout and leave the product contracts unchanged.

## Product placement

Standing requirements are preserved byte-for-byte. Every new change uses `touches`,
not an amendment. Product areas and all five target nodes were re-read through
current tools before capture.

| Key | Contract | ID | Owning slots |
| --- | --- | --- | --- |
| C | Codex Workflow Support | `7e14ce05-95ad-4fa4-adc9-73d0c6742566` | 1–6 |
| T | Repository trust cannot widen execution/credentials | `1bb0333a-d834-4e68-81d6-d728c2f8fcef` | 1–6 |
| S | Sidecar sessions | `1710be37-554f-47bf-a9e0-609a6ab90768` | 3–6 |
| M | Consistent vendor and model resolution | `e4b6edfe-b8e0-4b6a-87d6-b0a79cca4eeb` | 3, 5, 6 |
| K | Per-user credential store | `2c0a3e60-2840-4695-8aee-fb720b6f9a1e` | 2, 5 |

Slot 0 touches all five contracts for capture only; slot 1 touches C/T; slot 2
C/T/K; slot 3 C/T/S/M; slot 4 C/T/S; slot 5 C/T/S/M/K; slot 6 C/T/S/M.

## Ordered work and ownership

The Git review order is #1189 → #1104 → #1107. The first two are plans.
Their merge alone cannot satisfy a Rex implementation dependency. Integrate
the reviewed #1189 implementations into #1107 before resuming its owner.

| #1189 task | Owner | Delivery |
| --- | --- | --- |
| `4dd8c664-c160-4616-a4e0-75200a486fe0` | Codex | Tool, argument and role contract with access tests |
| `432c7959-495b-4bac-861d-9e8642308c68` | Codex | Narrow unattended reads with verified servers, explicit tool allowlist and per-tool approval |
| `f5b938b9-2dd2-4196-8295-d2753b50bd85` | Claude | Server checks for both vendors, including tools, resources and continuations |
| `c4c1b3ff-329a-4643-83cb-7c3e34c5cf0a` | Claude | Hench persists validated findings and supplies scripted fixtures |

Each row blocks the next. Start from the reviewed predecessor in a clean
worktree, with one `feat/` draft per task. Claude reviews the Codex handoff
and Codex reviews the Claude handoff. Neither replaces required run review.
A reviewer with independent authority reports only. Self-repair may retain
unchanged executor authority. Shared Git claims remain visible by design.

Slot 1 depends on completed planning root `e1f1750a` and applied change
`79595df8-b15d-4de9-8306-1f4b2836c917`. Task `722f0341` also names the
last Claude task directly. Its successor `5d599339` owns the only installed
MCP acceptance campaign. Slot 2 owns native controls over direct file,
shell, network, Git and credential access. Each later slot waits for the
previous change and its reviewed handoff. Assignees identify responsibility,
independently of runtime vendor selection or temporary worktree claims.

| PR slot | Change | Work units in execution order | Predecessor change | Owner/status |
| --- | --- | --- | --- | --- |
| 1 | `1db22861-16c4-4361-92a5-692d63fc46c8` | 1. `25270990-b5b0-413c-9719-6f70e9c3d38f`<br>2. `722f0341-7454-4ac9-bd16-cf97cd090e24`<br>3. `5d599339-5a76-42db-a124-5d816c4161b8` | `e1f1750a-083b-4e37-83df-ab92e2fd90de` + `79595df8` | Codex — waiting for #1189, review gate and proof on #1107 |
| 2 | `cf5b4ccc-b418-41db-b2ad-a0c38097e8a9` | 1. `946c5cd9-4b76-4901-bd01-6649a70e284a`<br>2. `04dc7d8a-253c-449f-8a9c-70fa5cfbb878`<br>3. `c06702da-6729-4f88-831f-cf016b95b984` | `1db22861-16c4-4361-92a5-692d63fc46c8` | codex-hardening-pr-2 — NOT STARTED |
| 3 | `7fe76a6f-78e4-4289-b7a5-4d41bc24d5fd` | 1. `262fd7de-b9da-4954-9cc8-bd159e25e3de`<br>2. `64c4375c-fb8f-486d-99e2-2d8308d76a9c` | `cf5b4ccc-b418-41db-b2ad-a0c38097e8a9` | codex-hardening-pr-3 — NOT STARTED |
| 4 | `9c0f7809-98cf-49be-a03a-3b1646c2e29a` | 1. `cae39f80-8664-4bac-ae6e-226972e1adac`<br>2. `2d86d1ce-55f0-4930-8804-f046785cc81c`<br>3. `8e8ad8de-6cae-44b8-afe3-7f2d44ea5d73` | `7fe76a6f-78e4-4289-b7a5-4d41bc24d5fd` | codex-hardening-pr-4 — NOT STARTED |
| 5 | `0231fd52-2bcb-483f-bf77-bd89bb24d939` | 1. `4fb6419e-6d59-4e91-836f-e759c79fe327`<br>2. `fc02c0b7-84e9-4f2f-9bf0-62687ac0933b`<br>3. `bc1816c6-3449-4d0f-b48a-a87347104a58` | `9c0f7809-98cf-49be-a03a-3b1646c2e29a` | codex-hardening-pr-5 — NOT STARTED |
| 6 | `3d8ec610-aa8a-4983-8053-00cdd7d2a0b7` | 1. `f3311428-10bf-4ed0-a4e5-ec6c92722575`<br>2. `97acf4e3-73db-474a-9ee4-8f79e4b88241`<br>3. `5992c343-1ce0-4745-bdd7-efe08c8e3b5a` | `0231fd52-2bcb-483f-bf77-bd89bb24d939` | codex-hardening-pr-6 — NOT STARTED |

Run one work unit per invocation and stop; one owner may retain context for its
remaining work units. Each new change blocks the next numbered change. Task edges
and reused backlog edges express internal order too. An explicit `--task` can bypass blockers, so launch
with `--require-unblocked` and check the predecessor's review/evidence handoff as
well as its PRD status. PRD completion alone is not integration approval.

## Settings and sources

On 2026-11-24 the user explicitly chose to continue the prior Codex stack settings
in isolated owner checkouts. This resolves the conflict with main's shared
`llm.vendor=claude` / `claude-opus-5-5` settings. Never change shared config to make
the new stack run. Use an explicit ignored local override in each owner checkout,
and resolve the effective settings before execution; there is no supported
`--vendor=codex` work flag in this baseline.

| Setting | Required value | Source |
| --- | --- | --- |
| Executor vendor | Codex | User's 2026-11-24 selection; isolated local `llm.vendor` |
| Provider | `cli` | Saved `run.provider`, inherited from completed task `5d47b98c` |
| Executor model | `gpt-6-astra`, heavy tier | Saved `run.models.codex` / `run.tier`, same source |
| Review | Mandatory `self`, fresh distinct CLI session | Saved `run.review=true`, `reviewMode=self`; user brief requires distinct freshness |
| Reviewer model | `gpt-6.2-astra`, heavy tier | Saved `run.reviewModels.codex` / `run.reviewTier`, same source |
| Missing review | Refuse; `reviewOptional=false` | Saved run block; no optional-review flag |
| Test gate | Enabled; `skipTestGate=false` | Saved run; force with supported `--no-skip-test-gate` at launch |
| Gate command | `node scripts/run-all-tests.mjs affected {base}` | Main `.n-dx.json` `hench.testGate.command` |
| Gate rerun | `node scripts/run-all-tests.mjs {suites}` | Main `hench.testGate.rerunCommand` |
| Login | Existing Codex CLI login; no API key/account creation | User scope; explicit local `llm.codex.auth=cli` |
| Binary | Selected installed Codex CLI, no replacement | Resolve actual path/version at dispatch; originally `0.167.0-alpha.3.2`, now `0.178.0-alpha.5` on the review Mac |
| Permission mode | No Claude permission-mode override on Codex | Resolver reports vendor-unsupported; native Codex policy must remain truthful |
| Max turns | Configured 200, subject to trust-safe resolver fallback | Main `.hench/config.json`; exact effective value recorded in filled packet |
| Token budget | 0 (unlimited) unless effective existing config says otherwise | Built-in default; never invent a new cap silently |
| Review rounds | 2 absent a stronger existing setting | Built-in default |
| Freshness | Fresh owner and distinct review; no shared resumed reviewer | Brief, not an inference from `reviewMode=self` |

Saved run blocks preserve both literal Codex pins. They do not select the vendor
by themselves. Historical per-invocation `--skip-test-gate` exceptions and obsolete
context notes are not carried forward. Pair routing belongs to PR 1 and native policy to PR 2; they do not change the chosen owner-review mode. If a pin, login,
enforcement capability or required review is unavailable, stop with the exact
reason instead of substituting a model/provider/auth mechanism or weakening a gate.

## Backlog reconciliation

| Item | Current evidence | Ownership/disposition |
| --- | --- | --- |
| `fc02c0b7-84e9-4f2f-9bf0-62687ac0933b` | Pending. Provider forwarding and isolation landed in #1093; original real Azure-account criterion remains unproven. | Reuse under PR 5 owner; predecessor is managed-config task. Preserve the Azure criterion unchanged. No paid account was inspected or created. |
| `350dbd5a-c148-4ba1-ab80-683fa5c2ac0d` | Shell credential evidence `054e2c9c` completed in `48304632b`. | Keep remaining credential-store work separate. PR 2 continues from `946c5cd9` to `04dc7d8a`. |
| `bd53209a-99f9-4ad6-863d-7512e66a1c2e` | Historical exported-key policy complaint; title is not proof of current behavior. | PR 2 boundary-evidence owner reproduces and documents current safe posture. Existing task stays open outside automatic completion; exposing more credentials requires an explicit substantive policy decision. |
| `cb238ec9` / `7ce15d95` / `a10f7f31` / `68b2709d` | Claude deny abbreviations, API-store wording, Claude scrub claims, OS keystores. | Retained outside this stack; no wholesale credential-store absorption. |
| `cde3b8f7-640e-472b-9b96-a3f578edefa6` | Main pairs results within a turn as of `cb21e6073`. | Completed. PR 3 continues from `262fd7de` to `64c4375c`. |
| `97acf4e3-73db-474a-9ee4-8f79e4b88241` | The original label no longer reproduces. `d0f11344b` removed the tile. The picker in `packages/web/src/viewer/components/sidecar-drawer.ts:493,557–568` uses `agent.vendor` and `sidecar-agent-names.ts` maps Codex by name. | PR 6 verifies configured and pinned models in the current UI. Keep open pending browser evidence. |
| `5e12c9b2-f2d7-4933-a04e-6cfa15992879` | Codex preflight codes shipped in help in `beee0ca75`. | Completed. Only `97acf4e3` blocks `5992c343` directly. |
| `55f8ac69-075a-427f-b600-5b705496ff76` | Completed catalog/picker validation repair in first stack. | Preserve completed status and behavior. No generalized opaque-model expansion. |

Existing changes remain in their original folders to preserve provenance; owner,
dependency and reconciliation notes were edited through supported tools. No old
failureReason or title is used as a current completion or defect verdict.

## Historical evidence, validation and warnings (November 2026)

The [support matrix](codex-hardening-support-matrix.md) assigns every coverage gap
and describes required evidence. [Validation evidence](codex-hardening-pr0-validation.json)
records the baseline and final checks compactly. Required startup suites passed
at baseline: 2 files, 14 tests; dependency drift check passed and local builds
used current-main sources. No implementation test, native enforcement test,
live model/account call or browser flow was run by PR 0.

Baseline Rex validation returned `ok: true`: schema/version, DAG and blockedBy
cycle checks pass. Existing warnings: 1 stale in-progress task (`0cd4914e`), 15
timestamp inconsistencies and 3 parent/child status inconsistencies. Structure
health separately reported 488 warning-level tree rules: 338 unreviewed specs,
81 release-token titles, 65 criteria-growth and 4 capability-criteria warnings;
zero reader warnings. Git landing diagnostics reported 1,037 missing historical
landing attributions against `origin/HEAD`; these are diagnostics, not evidence
that the already-verified historical parity PRs are unmerged. No unrelated repair
is included. Final validation must compare warning identities, not only totals.

PR 0 changes no publishable package source or public contract, so CI's
package-source changeset rule does not require a changeset. Do not add an empty
changeset. Implementation PRs require scoped patch changesets, atomic code/PRD
commits, and a final contiguous `N-DX`, bare `N-DX-Item`, `Co-Authored-By` block.

## Dispatch, integration and remediation

[PR 1 #1107](https://github.com/en-dash-consulting/n-dx/pull/1107) targets
`codex/codex-hardening-pr0`. Its branch records completed executor work
and an unfinished reviewer task after a gate timeout. Follow the
[current startup contract](codex-hardening-pr1-startup.md). Use the
implementation branch for run state. Never dispatch from this planning copy.

Owners 2–6 have no dispatch yet. Use new `feat/` branches in isolated
worktrees from the reviewed predecessor. Each draft targets its predecessor.
Confirm the exact base and handoff before starting. Follow the task order,
pins and evidence requirements above and in the support matrix.

Before dispatching a successor, read a compact handoff containing committed owned
paths, exact base/head and PR target, task IDs/status, validation commands/results,
mandatory fresh distinct review report and disposition, evidence links, stable
interface and downstream impact. CI is separately pending/passed/failed/skipped;
local results do not imply CI passes. No must-fix or should-fix silently defers.
Missing native/account/platform evidence keeps dependent work blocked.

The coordinator alone schedules restacks or baseline changes, after an owner is
idle and owned state clean. No force push or published-branch rewrite without
explicit user authorization. Never pair PRD/analysis/config writers in one
checkout, mutate shared real auth/global config, merge or enable auto-merge.

### Finding ledger

| PR/head | Task IDs | Comment/evidence | Severity | Owner | Disposition |
| --- | --- | --- | --- | --- | --- |
| PR 0, recorded by final handoff | Root planning change | Schema, graph, placement, warning comparison and startup evidence | — | coordinator | Capture only; independent feature review not claimed |
| PR 1, historical `f7813a74d` | `25270990` | Old CLI admission and Windows fixture failures | High | Codex | See December evidence on #1107. Platform claims need platform evidence. |
| PR 1, checkpoint `e97119c50` | `722f0341` | Gate timed out after 30 minutes | High | Codex | Waiting for #1189 and successful gate before live proof |

Use this remediation packet for each concrete finding: introducing PR and exact
head; affected task IDs; linked comment and minimal reproduction; severity and
must-fix/should-fix verdict; required acceptance evidence; owning session; affected
successors/interfaces; disposition; repaired head and affected validation/review
results. Reactivate the original owner when useful, otherwise supply its compact
handoff to a fresh repair session. Re-run affected gates after repair/restack,
not unchanged gates repeatedly. Report measured token/cache usage when available;
session count alone is not a cost measure.

### Stop boundary

PR 0 covers planning and documentation only. Keep PR 1 implementation and
validation on its own branch. Do not dispatch PR 2 before the PR 1 handoff.
