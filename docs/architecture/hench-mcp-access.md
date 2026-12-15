# Hench MCP authority contract

Contract version 1. This specifies the sibling adapter, server enforcement and
review tasks; it does not claim those protections already exist. #1107 owns the
single authenticated live proof. Both vendors must implement the same decisions,
without a Rex → Sourcevision or Sourcevision → Rex import.

## Operations and roles

The independent, exhaustive tool/resource inventory is
`tests/helpers/hench-mcp-contract.js`. Stdio and HTTP tests compare actual
registrations against it, separately from manifest parity and annotations.

| Role | Lookup/resources | Preview | Execute | Repair source | Persist PRD/findings/claims |
| --- | --- | --- | --- | --- | --- |
| Executor | yes | yes | trusted only | yes | scoped writes below |
| Self-review, including a fresh session | yes | yes | trusted only | yes | scoped writes below |
| Independent review | yes | yes | no | no | no; return report |
| Hench controller | yes | yes | trusted only | delegate | yes |

Repair means editing assigned repository source through separately confined file
or shell tools. Executor and self-review may call `update_task_status` (`id`) and
`append_log` (`itemId`) only for the assigned task; missing or foreign IDs refuse.
Completion remains held until Hench accepts the run, including when `force` is
requested. Both may call `add_item` and apply `place_change` within the assigned
project. These exceptions do not grant other mutations. Hench validates and
persists review findings once and owns claims. Review findings are report output,
not an invitation to use `add_item` to bypass controller persistence. Claim
coordination may use the shared Git directory, but release must verify the holder
and assigned checkout. It must never release another worktree's claim.

Mixed tools are argument-sensitive:

- `merge_items`: only `preview: true` previews; omitted/false applies.
- `reorganize`: omitted/empty `accept` previews; nonempty `accept` applies.
  Preview can contact an LLM unless `mode: fast`; it is not a pure lookup grant.
- `place_change`: neither `target` nor `propose` previews; either persists.
- `verify_criteria`: omitted/false `runTests` maps criteria. Explicit true is
  execution, requiring both role authority and repository execution trust.
  Trust alone grants no role authority. Existing untrusted mapping-with-note
  behavior must not be mistaken for successful execution.

The manifest's read tier means safe to auto-approve by NAME for arbitrary valid
arguments. Mixed tools therefore remain outside it even when their default is
non-mutating. A granted name does not grant every argument combination. Validate
arguments strictly (including unknown keys and nested fields) before classifying;
deny malformed arguments, unknown servers/names/URIs and unsupported operations.
Annotations are descriptive, never authority. Resources need the same binding as
tools: `resources/read` is not an escape hatch around a tool allowlist.

## Assigned-root and server identity interface

The launcher supplies this immutable logical record to the adapter and #1107;
field names below are the versioned handoff, not current CLI flags:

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
    transport: 'stdio' | 'http';
    toolNames: string[];
    resourceUris: string[];
  }>;
  argumentPolicyDigest: string;
  executionTrustDigest: string;
  confinementDigest: string;
}
```

Stdio identity binds the resolved executable, owning n-dx install, exact args,
cwd and controlled environment. Managed HTTP is refused before connection or
dispatch, including tools, resources and fallback routes. Unmanaged HTTP retains
its existing behavior and is tested separately. A loopback address or familiar
server name is not an identity. Do not contact a substituted endpoint to discover
whether it is trustworthy. Client root changes cannot rebind a managed launch;
missing/mismatched roots refuse before returning any fallback project data.

Fresh, retry, resume and fork must all receive explicit authority. Resume/fork
are permitted only when effective permissions, assigned task, canonical checkout,
verified server identities, argument policy, execution trust and confinement are
unchanged and the CLI can demonstrably preserve them. Executor and self-review
are equivalent under those conditions: compare effective rights, not role labels.
Compare sorted sets and verified identities, not raw path spelling. Revalidate
on every continuation. Otherwise require a fresh binding or refuse. Independent
review always starts fresh, even after independent review. Configured mandatory
freshness also overrides equivalence. A fresh self-review retains executor rights.

The initial unattended Codex grant contains only enumerated pure lookups, not
mixed tools, execution or mutations. Pin server identity and `enabled_tools`
independently of per-tool approval. An ambient approval of `add_item` must not
make it available. Never copy Sidecar #998's server-wide approval: its broker has
operator cards that these servers do not have.

Required calls fail within the configured startup/tool timeout with a redacted
category: `unavailable-tool`, `wrong-project`, `approval-required`,
`permission-denied`, or `unsupported-continuation`. Record role, operation,
transport and identity digest; omit credentials, absolute operator paths and
project payloads. Never silently retry against ambient registrations.

MCP controls do not confine filesystem/shell access, the server process or native
credentials. Those require independent controls; a green scripted suite is not
proof of end-to-end session isolation.

## Baseline and handoff evidence (2026-12-15)

Before behavior changes, the existing `codex-mcp-contract.test.js` passed 16/16.
The session's Rex `get_item` failed before dispatch: “MCP tool call requires
approval, but approval policy is never”. This is an observed approval failure,
not evidence about the requested item's contents or its assigned root.

PATH-selected CLI: `codex-cli 0.178.0-alpha.5`. Help advertises exec, resume,
fork, review and strict config; `-c` is accepted but deprecated. A disposable
project and disposable child-only Codex home, with no credentials copied, tested
`mcp get rex --json`. Ambient config declared `ambient-server`, enabled
`add_item,get_item` and server-wide approval. The repeat probe also declares
conflicting per-tool approval (`add_item=approve`, `get_item=prompt`). Explicit overrides returned
`assigned-server` and only `get_item`. No server was launched. The output does
not expose approval mode, so approval precedence is UNVERIFIED, even though the
override parsed. The repeatable opt-in probe is
`tests/integration/hench-mcp-cli-capability.test.js`.

Precedent inspected locally: Sidecar #998 (`a736bfca2`), especially
`packages/web/src/server/sidecar/spawn-policy.ts`. Scoped config is useful;
server-wide approval and assumptions about older CLI versions are not portable.

UNVERIFIED: selected dispatch binary identity beyond PATH resolution; real
authenticated fresh/retry/resume/fork/review tool calls; returned assigned-root
sentinels; per-tool approval precedence; managed-policy interactions; preservation
of native login; live HTTP/hub session isolation. These require the sibling
adapter/server tasks and #1107's live proof. Do not upgrade these claims from
config parsing or mocked tests. HTTP listener creation returned `EPERM` in this
session; the HTTP cases were added but could not run here. The stdio cases ran
against real servers. Strict unknown-key rejection remains a server/adapter
implementation obligation, distinct from the tested malformed-argument errors.

Blocked correction: the canonical adversarial-review skill still incorrectly
claims `runTests` defaults true. Correct it to false, retaining the explicit
`runTests: false` call, then regenerate both vendors' skill copies. This session
could not write the protected `.agents/skills/` copy (`EPERM`); the canonical
skill was left unchanged to avoid committing generator drift. This remains an
acceptance gap, not a behavior change or a verified completion.

### Revised-role checkpoint (2026-12-15)

The selected CLI remains `codex-cli 0.178.0-alpha.5`. Before these revisions,
the contract unit suite passed 20 tests and the selected-CLI/stdio baseline
passed 19. Afterward, the contract, CLI probe, stdio, HTTP and changeset suites
passed 57 tests with two HTTP cases skipped because loopback binding was denied.
The required CLI-dev and scheduler-startup suites also passed. No production
package changed, so no package rebuild was needed.

The unmanaged stdio baseline now explicitly demonstrates that an otherwise valid
lookup with an undeclared argument succeeds. That is not managed authorization:
strict rejection (including nested arguments) is still required from the sibling
adapter/server implementation. Managed HTTP refusal is pinned in the independent
decision oracle only; it is not evidence of an implemented transport guard.

The previous full gate had loopback `EPERM` failures and many Hench failures
reading the operator Codex configuration before the mocked CLI call. Additional
rollback, process cleanup, slot and Rex usage assertions remain unresolved.
The rollback, kill-tree and usage-window test files have no changes in
`main..HEAD`. These are recorded, not suppressed or presented as passing.
Scoped contract tests avoid that unrelated full-gate load and do not read or
change operator settings. The real CLI probe uses disposable project/config
directories and distinguishes parsed configuration from actual tool-call evidence.

Do not dispatch task 432c7959 until Claude contract review and the canonical skill
correction are complete. The permission oracle is a handoff specification, not a
replacement for the sibling task's strict validation and verified launch binding.
The requested fresh, tool-free Claude CLI review was attempted with no MCP
servers and session persistence disabled; it timed out after 55 seconds without
a result. This is not review approval. The task remains incomplete.
