# Resuming #1107

Codex owns change `1db22861` on the existing draft
`codex/codex-hardening-pr1` targeting `codex/codex-hardening-pr0`.
Read the [owner table](codex-hardening-stack.md) and, on #1107, the
evidence in `docs/coordination/codex-executor-mcp-binding.md`.
The November checkpoints preserve history. They do not grant execution.

1. Confirm the actual branch, clean worktree, predecessor SHA, Rex root
   and effective vendor. Preserve CLI login, binary, organizational controls
   and saved model pins. Never change shared configuration or trust.
2. Integrate reviewed #1189 work. Require completed change `79595df8`,
   including Claude's `c4c1b3ff` fixture handoff. Verify the completed
   executor task `25270990` on #1107. Do not replay it from #1104.
3. Inspect the failed test gate for reviewer task `722f0341`. Check that
   the intended command is trusted and executable and the required tests
   actually run. The bind-aware launcher belongs to the validation stack
   (#1186). Do not copy that patch into #1107 or skip a mandatory gate.
4. Preview the selected task with
   `ndx work --task=<full-id> --resolve --require-unblocked .`.
   Read diagnostics even on exit zero. Stop for an unresolved dependency,
   unsupported policy, missing approval or mismatched configuration.
   Only when admitted, use `ndx work --task=<full-id> --require-unblocked .`
   for one task. Require the saved `gpt-6-astra` executor and fresh
   `gpt-6.2-astra` reviewer with distinct recorded identity.
5. After reviewer acceptance, use `5d599339` for one installed-client
   campaign with both vendors, real servers and disposable worktrees.
   Record the base and head, versions, roles, tool results, file hashes,
   refusals, reports, gate outcome and missing evidence. Request independent
   Claude review before handing off to native policy in slot 2.
