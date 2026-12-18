# Hench MCP authority contract

Version 1 defines what the adapter, servers and review workflow must enforce.
This draft supplies a specification and tests. The runtime changes follow
separately. Both vendors use the same rules. Keep Rex and Sourcevision
independent. #1107 owns the combined installed-client acceptance run.

## Operations and roles

The independent, exhaustive tool/resource inventory is
`tests/helpers/hench-mcp-contract.js`. Stdio and HTTP tests compare actual
registrations against it, separately from manifest parity and annotations.

| Role | Lookup/resources | Preview | Execute | Repair source | Persist PRD/findings/claims |
| --- | --- | --- | --- | --- | --- |
| Executor | yes | yes | no | yes | scoped writes below |
| Self-review, including a fresh session | yes | yes | no | yes | scoped writes below |
| Independent review | yes | yes | no | no | report only |
| Hench controller | yes | yes | no | delegate | yes |

Repair means editing assigned repository source through separately confined file
or shell tools. Executor and self-review have the following Rex permissions.

- Require the assigned task ID for `update_task_status` (`id`) and `append_log`
  (`itemId`). Reject missing or foreign IDs.
- Allow `in_progress`, `pending`, `failing`, `blocked` and `deferred`. Deny
  `deleted`, `cancelled` and unknown values, including forced requests. Accept
  `completed` only as a request held for Hench. If the hold cannot be durably
  recorded, refuse the request. Force cannot bypass the hold.
- Require a nonempty `append_log.event`.
- Allow only `title`, `type`, `level`, `parentId`, `shortTitle`, `summary`,
  `description`, `priority`, `prioritized`, `acceptanceCriteria`, `tags`,
  `source`, `assignee`, `blockedBy`, `touches` and `discoveredFrom` on
  `add_item`. Require a nonempty title. Allow only `change`, `task` and
  `subtask` as types. A v2 addition without a type defaults to a change.
  Refuse all other fields, including `run` and `amends` even when empty or
  null. Use the bound role regardless of `NDX_AGENT_RUN`.
- Resolve the effective type (including legacy `level`) and any parent alias
  in the write transaction. Require a verified resolution of that exact input.
  When the assignment is a change, refuse a task or change directly beneath
  it, including an addition that defaults to `change`. A task split moves work
  outside the assignment. An open nested change prevents completion. Keep follow-ups
  in a separate change with `discoveredFrom: { item: "<assigned id>" }`. If
  supplied, this field must identify the assignment. Subtasks remain available
  under a task. Step 3 of the default managed workflow must explain this
  distinction when `f5b938b9` implements enforcement.
- Allow `place_change` with the change ID alone for preview. To record placement,
  require a target and an explicit `relation: "touches"`, and verify under the
  write transaction that the requested change has no amendments. Deny a missing
  or mismatched lookup. Even a touch can clear pending human confirmation on
  an amendment. The inferred relation could also amend product requirements.
  Refuse `amends`, `propose` and amendment fields (`proposed`, `criteria`, `summary`).
- Executor and self-review intentionally bypass Inbox triage. A change they
  add with `touches` never enters the Inbox. Recording a touch on an
  amendment-free change removes it from the Inbox, even if someone else
  created it or a person left it there. In either case, `ndx work --loop`
  can select the change without a person placing it. Placement does not
  check who created the change, and `discoveredFrom` does not restrict it.
  The project owner accepted this behavior on December 16, 2026.

Hench owns claims. Reviewers submit findings through their reports. Only Hench
validates and persists those findings. Match duplicates using Hench’s own
validated report records. Executor-controlled `source` and `discoveredFrom`
cannot suppress a finding. The servers cannot distinguish a finding from a
follow-up. A self-reviewer who adds a change through `add_item` uses the
follow-up rights above. Hench does not deduplicate that change or hold it for
operator approval.

Claim coordination may use the shared Git directory. Release must verify the
holder and assigned checkout to prevent releasing another worktree's claim.

### Operations that depend on arguments

- `merge_items` previews only with `preview: true`. Omitting the flag or setting
  it to false applies the merge.
- `reorganize` previews when `accept` is omitted or empty. A nonempty
  value applies changes. Even a preview can contact an LLM unless the caller
  selects `mode: fast`. Keep it out of the unattended read grant.
- `place_change` previews when both `target` and `propose` are absent. Either
  argument records a change.
- `verify_criteria` permits only absent or false `runTests` for mapping.
  Reject null, strings, numbers and explicitly undefined values as malformed.
  Explicit `runTests: true` requests execution and is denied in every managed role, even on trusted
  projects, until the MCP server process is confined. Executors can test through
  their separately sandboxed shell. Unmanaged behavior stays unchanged. A mapping
  result alone supplies no evidence of test execution.

Only tools that perform pure lookups for every valid argument can receive
unattended approval by name. Validate arguments strictly, including unknown
keys and nested fields, before classifying. Reject malformed arguments,
unknown servers, names and URIs, and unsupported operations. Tool annotations
cannot grant authority. Apply the same server and project checks to
`resources/read` and restrict reads to the allowed resource URIs.

## Assigned-root and server identity interface

The launcher supplies this immutable logical record to the adapter and #1107.
These fields describe the contract between components.

```ts
interface McpAuthorityV1 {
  version: 1;
  assignedRoot: string; // absolute realpath of the verified checkout
  checkoutIdentity: string; // verified Git worktree identity, not just repo commonDir
  assignedTaskId: string;
  role: 'executor' | 'self-review' | 'independent-review' | 'hench';
  mandatoryFresh: boolean; // trusted launch policy, not a tool argument
  executionTrusted: boolean;
  servers: Array<{
    name: 'rex' | 'sourcevision';
    identity: string; // digest of verified launch/endpoint identity, not a display name
    transport: 'stdio';
    toolNames: string[];
    resourceUris: string[];
  }>;
  argumentPolicyDigest: string;
  executionTrustDigest: string;
  confinementDigest: string;
}
```

Stdio identity binds the resolved executable, owning n-dx installation, canonical
project directory, ordered argv and only the environment declared by the
launcher, sorted by key. Do not hash ambient process environment.
The verified launcher identifies the exact argument positions and environment
keys carrying role, task, policy and temporary launch values such as temp paths.
Replace each such value with a typed placeholder, preserving its argument
index or environment key. Slot declarations are `{index, kind}` for argv and
`{key, kind}` for environment, with kind role, task, policy or temporary.
Moving a slot, deleting it or changing its kind changes identity. Tag
literal values separately so their text cannot collide with placeholders.
Reject unknown kinds, duplicate slots, out-of-range indexes and missing keys.
Never let callers select slots. Compare the handoff through effective rights
and the task and policy fields. Verify realpaths and installation identity independently.

Reject duplicate server names and malformed bindings before comparison or
dispatch. Refuse managed HTTP before connection or dispatch, including tools,
resources and fallback routes. Unmanaged HTTP retains its existing behavior.
Never contact a substituted endpoint to establish trust. Client root changes
cannot rebind a managed launch. Refuse mismatched or missing roots before
returning any fallback project data.

## Session lifecycle

Revalidate every launch, retry, resume and fork. Ordinary continuation requires
verified CLI support and the same task, canonical checkout, effective rights,
verified servers, argument policy, execution trust and confinement. Compare tool
and resource sets independent of order. Executor and self-review have equal
rights under otherwise identical bindings. Session reuse has additional rules.

- Independent and mandatory-fresh reviews start fresh. Ordinary self-review may
  resume only the same task's executor session with matching effective authority
  and verified CLI support. Never start a review from a prior review.
  `mandatoryFresh` governs the review launch only. Executor retries remain allowed.
- Hench stores the following record alongside the verified review binding.
  For a missing report only, allow one recovery in that attempt's own session,
  including mandatory-fresh self-review. Match the verified attempt and session
  IDs, review role, freshness policy and effective authority. Require verified
  CLI support. Independent review stays read-only.
- An orientation source carries only the verified root, checkout identity and
  confinement digest. It has no MCP authority, role or task. Permit a fork
  into an executor with its own freshly verified binding on that same checkout.
  Require verified proof that the source confinement is no broader than the
  executor's, and fork under the executor's own confinement without inheritance.
  Allow `read-only` to `workspace-write` and refuse the reverse. A digest
  alone cannot prove the subset relation. Missing proof fails closed.
- Batch cannot resume the previous task's session across a change of task ID.
  Start fresh or fork from a verified orientation source.

```ts
interface ReviewAttempt {
  id: string;
  sessionId: string;
  missingReport: boolean;
  recoveries: 0 | 1;
  verified: boolean;     // Hench verified this record against the review binding
  nextId: string;        // Recovery attempt ID must equal id
  nextSessionId: string; // Recovery session ID must equal sessionId
}
```

## Unattended Codex access

The initial unattended Codex grant contains only enumerated pure lookups.
Exclude mixed tools, execution and mutations. Pin server identity and `enabled_tools`
independently of per-tool approval. An ambient approval of `add_item` must not
make it available. Sidecar #998 uses operator approval cards. These servers
lack that safeguard, so never copy its server-wide approval.

Required calls fail within the configured startup/tool timeout with a redacted
category chosen from `unavailable-tool`, `wrong-project`, `approval-required`,
`permission-denied`, or `unsupported-continuation`. Record role, operation,
transport and identity digest. Omit credentials, absolute operator paths and
project payloads. Never silently retry against ambient registrations.

MCP controls do not confine filesystem/shell access, the server process or native
credentials. Verify these boundaries separately.

## Evidence and handoff

On December 15, 2026 the unattended reviewer received an approval refusal
for Rex `get_item`. The call never reached the server. It supplied no evidence
about the contents or identity of the project.

The disposable CLI probe uses Codex `0.178.0-alpha.5` with an isolated home
and project. The ambient server enables `add_item` and `get_item`, approves
the server and sets individual approval for `add_item` and a prompt for
`get_item`. With explicit overrides, `codex mcp get rex --json` returned
the assigned server command and only `get_item` in the enabled list.
That subcommand does not support `--strict-config` or show approval mode.
Actual tool approval, returned project sentinels and continuation behavior
still require the adapter tests and the installed-client proof.

Both unmanaged transports currently accept a lookup with an undeclared
argument. The host tests exercise this baseline for Rex and Sourcevision
over stdio and HTTP. Managed launchers must refuse HTTP before connecting.
Servers must reject unsupported arguments before dispatch. The contract tests
model transport refusal. The decision oracle requires explicit validation
and identity verification before any allowance. The launcher verifies the
binding. The server validates arguments because the vendor CLI sends calls
directly to the server. Neither decision accepts caller-supplied evidence.

The inventory is exact. Rex `assign_to_branch` (#1010) is classified
persist: every call writes `state.yaml` delivery rows and it has no preview
mode. It stays outside the unattended read grant and out of Hench's agent
Rex tools.

The shared production types and policy belong in `@n-dx/llm-client`. Hench
will consume them through its LLM gateway. Rex and Sourcevision will use them
independently. Keep the test inventory independent of production annotations
and policy.

Task `432c7959` creates `McpAuthorityV1`, the server identity function and
pure read grants in `@n-dx/llm-client`. Check each against the independent
inventory and account for the Hench gateway export budget.
One shared function computes `argumentPolicyDigest` from a versioned policy.
Task `432c7959` supplies only the read grant. Task `f5b938b9` extends that input
with write and argument rules. A changed digest prevents session reuse.

Task `f5b938b9` checks server enforcement against the same inventory.
Until then, only pure lookups receive unattended approval and strict
server argument checks remain pending.
Task `c4c1b3ff` owns Hench finding persistence.

Keep `432c7959` blocked until Claude rechecks this revised contract and the
mandatory gate for `4dd8c664` passes.
The combined proof in `5d599339` must compare actual results from both
vendors in sibling worktrees. A passing fixture alone cannot establish
isolation in an authenticated session.
