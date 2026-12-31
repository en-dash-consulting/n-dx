# Gateway Modules

When a package imports from another package at runtime, all imports are concentrated into a single **gateway module**. This makes the cross-package dependency surface explicit, auditable, and easy to update.

## Current Gateways

| Package | Gateway file | Imports from | Purpose |
|---------|-------------|--------------|---------|
| hench | `src/prd/rex-gateway.ts` | rex | Store access, tree traversal, task selection, timestamps, auto-completion, finding acknowledgment, and the v2 surfaces: layout and store detection (`prdLayout`, `isChangeLayerStore`), selection (`findNextWorkTask`, `findActionableWork`, `resolveWorkById`, `openChangeTasks`: the open tasks a `--task` on a change is refused naming when none can run), the brief (`buildChangeBrief`, and `listAttachments`: the images attached to the unit's change, which the brief names), completion (`completeV2Work`), tree bookkeeping (`isAppliedChange`, `indexTree`, `enclosingChangeIds`, type `V2Tree`), the Inbox hold `--task` refuses on (`awaitsPlacement`) and the reader (`loadPrdModel`: which untracked intent files beside a completion's `state.yaml` hold rows there). Export ceiling enforced by `tests/e2e/architecture-policy.test.js`: 70 |
| hench | `src/prd/llm-gateway.ts` | @n-dx/llm-client | Config, constants, JSON parsing, output formatting, process execution, token parsing, model resolution, the vendor session drivers (`claudeSessionDriver`, `codexSessionDriver`, `vendorSessionDriver`: turn argv for a fresh, resumed or forked session, line parsing, session-id capture) that the CLI adapters build on and llm-client's resumable sessions share, and the hench keys `hench config` writes to `.n-dx.local.json` (`HENCH_LOCAL_ONLY_SETTINGS`, `writeHenchLocalSetting`), and the local-server chat request (`fetchLocalCompletion`: streamed and assembled, with the connection retry and malformed-output resend), what the agent is denied of the credential store (`agentCredentialDenials`: the store's path and the commands that read a credential — the Keychain read and each configured helper — so the guard and the Claude CLI deny rules keep the agent away from both); Codex effort capability validation (`resolveCodexCliEffort`); direct Responses agent provider (`createOpenAiApiProvider`, `supportsOpenAiTurns`); the operator's agent prompt file (`agentPromptSection`: appended to every run's system prompt, read by the same reader the Sidecar uses); the CLI entry point's Windows command-search switch (`disableCwdCommandSearch`); the parent watch (`watchParentProcess`: a `hench run` the dashboard's epic-by-epic engine spawns stops its own tree when the server is killed outright); the run-end record of n-dx's own config (`recordProtectedConfig`, `protectedConfigChangedSinceRun`: the next run refuses to start on a write that landed after the backstop's last restore), and the run's hold on that config (`holdConfigForRun`: `ndx config` waits, and the dashboard refuses a save, while it is held), and n-dx's own write to that config (`beginOwnConfigWrite`: the pre-run gate's stash or discard moves the record forward for the files it puts back), and the accept itself (`acceptProtectedConfig`: `hench config accept` records the reviewed config under the config write lock, refusing while a run holds it or when the changes moved since they were shown), and the home credential paths (`HOME_SECRET_DIRS`: the sandbox never grants a symlinked git config entry that is, or resolves to, one of them), and where the sandbox switch lives and how it is written (`locateSandboxSwitch`, `sandboxGateWaysForward`, `writeSandboxMode`: the gate's message and `ndx work`'s offer name the same file the dashboard writes), and the update hold (`UPDATE_HOLD_ENV`, `RUN_OUTCOME_ENV`, `readUpdateHold`, `writeHeldForUpdateOutcome`: a dashboard loop stops between tasks while the hub holds new work, reading the file the hub writes and recording the outcome in the per-run file its project server named), and the Anthropic client options (`claudeApiClientOptions`: a custom `claude.api_endpoint` keeps `x-api-key`, the default host gets `Authorization: Bearer`), and the incomplete tree-kill warning (`describeIncompleteTreeKill`: the test gate and run interrupt warn when a kill could not read the process table); export ceiling 268 |
| web | `src/server/rex-gateway.ts` | rex | Rex MCP server factory, domain types & constants, tree utilities, PRD backup snapshots and `V2RestoreRefusedError` (the restore routes answer 409 `V2_RESTORE_REFUSED` on a v2 tree), and the v2 merge rule (`validateChangesMerge`, `mergeChanges`, `ChangesMergeOutcome`: the merge route, refinement merge and reorganize apply on a v2 tree), and the v2 model and product reports (`loadPrdModel`, `productReport`, `capabilityReport`, `computeEdges` (the area view's binding constraints), `indexTree`, `isOpenChange`, `isAppliedChange`, `specHash`, `nodeSpec` and the `V2Tree`, `RuleNode`, `ChangeNode`, `TreeIndex` types: the Product, Changes and capability views); includes the v2 product reads, the project settings rex owns (`rex.applyOn`, `rex.placement.autoAccept`: accepted values, defaults and parsers), the capability edit form (`handleProductEdit`, `ProductEditError`, `withPrdModelTransaction`), and parent auto-completion on a status write (`cascadeParentCompletion`, shared with `rex update` and MCP `update_task_status`), and adding a task under a v2 change from the detail panel (`addChangeNode`, the rule MCP `add_item` runs), and change placement (`suggestPlacements`, `recordPlacement`, `recordProposal`, `recordUnplacement` (the `/unplace` route), `ChangePlacementError`, `placementStrength` and their types: the Inbox routes and the area read rank every Inbox change in one batch, read the shortlist and place or propose through the rule `rex change place` and MCP `place_change` run), the v2 proposal accept (`changeInputsFromProposals`, `addProposedChanges`, type `ProposedWork`: accepted proposals land as Inbox changes through the mapping `rex analyze --accept` runs), and the v2 selectors (`findNextWorkTask` for Live; `findActionableWork` for `GET /api/hench/ready`: Ready to run lists the units `n-dx work --auto` can select, honoring change gates and the Inbox placement hold (`awaitsPlacement`: Inbox changes remain selectable when the product has no capability or constraint to place them on)), which changes run as one task (`changeWorkShape`: the `runsAsOneTask` flag on the served PRD and the change rows, and the run-settings save), whole-tree branch policy (`checkBranchGuard`, `branchGuardRefusal`), and the Inbox hold (`awaitsPlacement`: the change rows' held flag), and the Inbox rule (`isInboxChange`: the `/api/status` Inbox count and the rows' `inbox` flag, the one `get_prd_status` counts by), and "Draft with the model" (`draftChangePlacement`, behind `rex.placementDraft`: the `prd.place` model drafts a pick or a proposal and writes nothing), and the trailer-commit evidence (`loadTrailerCommits`, `loadCommitFiles`: the commits whose `N-DX-Item` trailer names a change and the files each changed, quoted by the Sidecar lens packets), and the duplicate rule (`findDuplicateItem`, `DuplicateItemMatch`: the Sidecar change-set card flags a proposed item that matches an existing one by the rule smart add uses), and Apply from a change's detail panel (`applyChange`: rex previews or applies under its lock, the entry MCP `apply_change` runs, with a refusal as data), and the release-plans check on the validate route (`checkStaleReleasePlans`: the rule `rex validate` runs), and the Sidecar status card (`handleUpdateTaskStatus`, `validateTransition`: the handler and transition rule MCP `update_task_status` runs), and Quick Add's image attachments (`attachImages`, `AttachmentError`: rex stores the images in the new change's folder under the PRD lock and refuses a file that is not an accepted image); the shared Rex usage reader (`extractRexTokenEvents`: completion diagnostics and command-owned totals stay identical in CLI/dashboard reports); the name rule (`nameCheckBeforeWrite`: the detail panel's edits and the status routes are refused, naming the item, when a new short title or title, or a reopen, would give an item a name an open item already shows), and the current user for the assignee filter (`resolveActor`: the identity `ndx work --mine` selects by), and generated short titles (`scheduleShortTitles`: rex names an item the dashboard created or retitled without one, after the route answers; `loadGenerateShortTitles`: the `rex.generateShortTitles` value rex acts on, shown on the Workflow page), and the area scan (`scanForAreas`, `addAreas`: Plan's Scan code for areas proposes product-map areas from the analysis on disk, and it and New area add them with a seed capability, by rex's rules), and PRD presence (`rexDirHoldsPrd`: Ready next and the run-plan card tell a project with no PRD to run init, not migrate), and the criterion-to-test mapping (`mapCriteriaToTests`: the desktop app's answer marks a line of what was agreed as checked by a test), and the name clash rule on its own (`findNameCollision`: a request saved from the desktop app keeps its draft's name only when no open item shows it); export ceiling 149 |
| web | `src/server/domain-gateway.ts` | sourcevision | Sourcevision MCP server factory, next-step derivation, the needs-work rule (`deriveNeedsWork`: the Analysis page's recommended fixes and "!" zones, shared with Graview), archetype override, iso-map builder, analysis artifact schema types, live analyze progress reader, analyze command-line check, cross-repo artifact types (repo identity, outbound, infrastructure); export ceiling 26 |
| web | `src/viewer/external.ts` | messaging, shared, schema | Viewer-to-server boundary gateway; export ceiling 70 |

## Rules

1. **One gateway per source package** — all runtime imports from a given upstream package pass through a single gateway. A consumer may have multiple gateways for different upstream packages.

2. **Re-export only** — gateways re-export; they contain no logic. Enforced by `domain-isolation.test.js`.

3. **Type imports through gateway** — `import type` must also flow through gateways to prevent type-import promotion erosion (a type import can be silently promoted to a runtime import during refactoring). Exception: web viewer files are exempt because the server/viewer boundary prevents them from reaching the server-side gateway.

4. **Messaging exemption** — `src/viewer/messaging/` files may import directly from `src/shared/` without going through `external.ts`. Enforced by `boundary-check.test.ts`.

5. **New cross-package imports** require a deliberate edit to the gateway, not a casual import in a leaf file.

## Intra-Package Gateways

Within the web package, `src/viewer/external.ts` concentrates all viewer-side imports from `src/viewer/messaging/`, `src/shared/`, and `src/schema/`. `RequestDedup` is canonically located in `src/viewer/messaging/request-dedup.ts` and re-exported through `external.ts` for viewer consumers.

## Rex v2 runtime surface

`packages/rex/src/public.ts` exports the v2 (product/change layer) surface in two blocks. #648 (on main) added the model: reader, tree types, index and the derived product computations. The selection-and-completion PR adds the runtime the MCP tools and CLI call: transaction, selection, completion, brief and `ChangeLayerStore`. hench's and web's rex gateways re-export the parts they need (roadmap PRs 35 and 36, stacked on this one), so consumers never import rex internals.

**A name is exported from `public.ts` once.** A second `export { X }` of a name is TS2300 "Duplicate identifier", so identical names on two branches do not merge cleanly: the restack onto #648 had to delete this PR's duplicate re-exports of `prdLayout`, `loadPrdModel`, `PrdModel`, `LoadPrdModelOptions`, `V2Tree` and `RuleNode`. Grep `public.ts` before adding a name.

| Concern | Exports |
|---------|---------|
| Reader (#648) | `loadPrdModel`, `prdLayout`, `V1_LEVEL_TYPES`, `NEWEST_SCHEMA`, `SchemaSkewError`; types `PrdModel`, `LoadPrdModelOptions`, `FolderStateKeys` |
| Tree and index (#648) | `indexTree`, `isAppliedChange`, `isOpenChange`, `isBuildingChange`, `isInboxChange`, `awaitsPlacement`, `specHash`, `nodeSpec`; types `V2Tree`, `RuleNode`, `TreeIndex`, `V2TreeEntry`, `IndexOptions` |
| Product computations (#648) | `computeProductStatus`, `productReport`, `capabilityReport`, `prdStatusReport`, `computeEdges`, `computeRealizedBy`, `computeLandings`; types `ProductStatus`, `CapabilityReport`, `PrdStatusReport`, `ProductEdges`, `Realization`, `ChangeLanding` |
| Transaction | `withPrdModelTransaction` (PRD lock held across load, mutate, write; refuses a v1 tree with `PrdLayoutError`); types `PrdModelEdit`, `PrdModelTransactionOptions`, `PrdModelTransactionResult` |
| Selection | `findNextWork`, `findActionableWork`, `resolveWorkById` (`null` for a change holding a change); `changeWorkShape` (unit, tasks or container: the one judgement selection, `resolveWorkById` and `claim_task` share); `enclosingChangeIds` (changes enclosing a ref, innermost first: a claim on any covers it, so a consumer claiming a task directly must refuse one inside a foreign-claimed change); `findNextWorkTask` (v1-shaped answer `get_next_task` returns), `completedWorkIds`; types `WorkUnit`, `WorkKind`, `WorkSelectionOptions`, `ChangeWorkShape`, `WorkShapeChild`, `NextWorkTask`, `NextWorkOptions` |
| Completion | `completeTask`, `completeChange`, `completeWork` (pure, on a `V2Tree`), `ChangeCompletionError`; `completeV2Work` (the transaction `update_task_status` runs: completes, applies per `rex.applyOn`, logs), `loadApplyOn`; types `ChangeCompletionOptions`, `ChangeCompletionResult`, `CompleteWorkOptions`, `CompleteWorkResult`, `V2Completion`, `V2CompletionOptions`, `ApplyOn` |
| Brief | `buildChangeBrief`, `renderChangeBrief`; types `ChangeBrief`, `ChangeBriefOptions`, `BriefCommands`, `BriefLogEntry` |
| Attachments | `attachImages`, `listAttachments`, `AttachmentError`; types `AttachmentImage`, `NodeAttachments` |
| Store | `ChangeLayerStore`, `isChangeLayerStore` (what `resolveStore` returns on a v2 tree) |

Covered by `packages/rex/tests/integration/public-v2-runtime.test.ts`, which imports only `public.ts`.

## Injection Seams

Some cross-zone dependencies use callback injection rather than gateway imports. These seams are invisible to static analysis:

| Injection site | Target module | Injected callbacks | Interface type |
|----------------|---------------|--------------------|----------------|
| `web/src/server/start.ts` | `web/src/server/task-usage.ts` (barrel facade over `task-usage/register-scheduler.ts`) | `broadcast`, `collectAllIds`, `loadPRD`, `getAggregator` | `RegisterSchedulerOptions` |

**Rules:**
- Prefer injection over import when the target would otherwise need to import from a higher-tier zone
- Every injection seam must have a named TypeScript interface
- New seams require an entry in this table

## Gateway JSDoc Template

```typescript
/**
 * Centralized gateway for <source-package> runtime imports.
 *
 * <Brief description of why this package needs runtime imports.>
 *
 * By concentrating all <pkg>→<source> runtime imports here, we ensure:
 * - The cross-package surface is **explicit** (N re-exports, not M scattered imports).
 * - The DAG stays **acyclic**.
 * - Future changes to <source>'s public API need only be updated in this single file.
 *
 * @module <pkg>/<gateway-path>
 * @see <path-to-sibling-gateway> — <sibling>'s equivalent gateway
 */
```

## Testing

Every gateway must have integration tests verifying:

1. **Re-export existence** — every symbol is callable/constructible
2. **Contract correctness** — at least one end-to-end scenario through the gateway
3. **Type alignment** — type re-exports match upstream public API

The Graview rex gateway also exposes `capabilityCodeFiles`: the proposed v1 product layer uses the migration's own applied-history aggregation to feed capability spec drafts, alongside the caller-supplied file evidence used for placement.

Hench also re-exports `resolveCodexCliEffort` through its llm-client gateway (ceiling 249): execution and review must validate effort against the same selected-client catalog as completion calls.

Hench re-exports `createCodexScratch` through its llm-client gateway: the provider and hench share private per-spawn temporary-directory ownership and cleanup.

Hench re-exports `assertCodexScratchEnvironment` through its llm-client gateway (ceiling 250): execution, review and completion verify native shell filters before model work, without changing those filters.

Hench re-exports `disableCwdCommandSearch` through its llm-client gateway (ceiling 252): the hench CLI entry point turns off Windows' current-directory command search first, as every n-dx entry point does, so a `git.exe` committed at a project's root never runs in place of git.

Web has no llm-client gateway: foundation imports are ungated (`domain-isolation.test.js`). The per-user credential store is the exception. `src/server/connections/connection-credentials.ts` is the only web file that may import a store function, enforced by `tests/unit/server/connections/connection-policy.test.ts`, whose list of store functions includes `storedCredentialNames`. Settings uses it to list and delete the connection credentials no connection uses (see [sidecar-connections.md](sidecar-connections.md#decisions)).
