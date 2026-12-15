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
| Executor | yes | yes | trusted only | yes | scoped writes below |
| Self-review, including a fresh session | yes | yes | trusted only | yes | scoped writes below |
| Independent review | yes | yes | no | no | report only |
| Hench controller | yes | yes | trusted only | delegate | yes |

Repair means editing assigned repository source through separately confined file
or shell tools. Executor and self-review may call `update_task_status` (`id`) and
`append_log` (`itemId`) only for the assigned task. Reject missing or foreign IDs.
Completion remains held until Hench accepts the run, including when `force` is
requested. Both may call `add_item` and apply `place_change` within the assigned
project. These exceptions do not grant other mutations. Hench validates and
persists review findings once and owns claims. Reviewers submit findings
through their reports. Only Hench may persist those findings. Claim
coordination may use the shared Git directory, but release must verify the holder
and assigned checkout. It must never release another worktree's claim.

### Operations that depend on arguments

- `merge_items` previews only with `preview: true`. Omitting the flag or setting
  it to false applies the merge.
- `reorganize` previews when `accept` is omitted or empty. A nonempty
  value applies changes. Even a preview can contact an LLM unless the caller
  selects `mode: fast`. Keep it out of the unattended read grant.
- `place_change` previews when both `target` and `propose` are absent. Either
  argument records a change.
- `verify_criteria` maps criteria by default. Explicit `runTests: true`
  requests execution, which requires both role authority and repository
  trust. Mapping with a note in an untrusted project does not establish
  that any tests ran.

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

Stdio identity binds the resolved executable, owning n-dx install, exact args,
cwd and controlled environment. Managed HTTP is refused before connection or
dispatch, including tools, resources and fallback routes. Unmanaged HTTP retains
its existing behavior and is tested separately. A loopback address or familiar
server name is not an identity. Do not contact a substituted endpoint to discover
whether it is trustworthy. Client root changes cannot rebind a managed launch.
Refuse missing or mismatched roots before returning any fallback project data.

Fresh, retry, resume and fork must all receive explicit authority. Resume/fork
are permitted only when effective permissions, assigned task, canonical checkout,
verified server identities, argument policy, execution trust and confinement are
unchanged and the CLI can demonstrably preserve them. Executor and self-review
have equivalent authority under those conditions. The role label alone cannot
invalidate a continuation. Compare sorted sets and verified identities. Revalidate
on every continuation. Otherwise require a fresh binding or refuse. Independent
review always starts fresh, even after independent review. Configured mandatory
freshness also overrides equivalence. A fresh self-review retains executor rights.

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
over stdio and HTTP. Managed launchers must reject unsupported arguments
before dispatch and refuse HTTP before connecting. The contract tests
model transport refusal. The operation classifier assumes that the managed
server has already validated the arguments.

The inventory is exact. If #1010 introduces `assign_to_branch`, classify it
explicitly before accepting the registry update. Keep it outside the
unattended read grant.

Claude reviews this contract before task `432c7959` begins. Task `f5b938b9`
owns server enforcement and `c4c1b3ff` owns Hench finding persistence.
The combined proof in `5d599339` must compare actual results from both
vendors in sibling worktrees. A passing fixture alone cannot establish
isolation in an authenticated session.
