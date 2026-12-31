---
id: "d948ddbb-b9aa-4b62-a439-ef4a90f84428"
type: "task"
title: "Latch the first stop reason in exec and settle by it"
slug: "latch-the-first-stop-reason-in-exec"
shortTitle: "Latch first stop reason, settle on it"
summary: "A stopped command will keep the reason it was first stopped for, so people see the true cause and the warning about missing output."
description: "packages/llm-client/src/exec.ts. The kill is shared (`kill ??=`), but the reason is not: `overflowed`, `timedOut` and `aborted` are separate flags, and `stopThenFinish` (timeout, abort) and `finishOverflow` race to call finish(). An abort or timeout that lands while the maxBuffer kill runs wins and reports its own error.\n\nDo:\n- Record one stop reason (overflow with its stream, timeout, or abort) at the moment the first stop starts, together with the kill. Later causes never replace it. Every settle path builds its error from that reason. Prefer one settle function over two that compete.\n- Keep these behaviours:\n  - An overflow stop still settles once its kill has finished and the child has closed or emitted a kill error, as now.\n  - A timeout or abort during an overflow kill still guarantees the call ends when the kill ends, even if the child never closes. Only the reported reason stays overflow. Do not simply ignore the timer or the abort.\n  - A timeout or abort that comes first stays the reason even if output passes maxBuffer during the kill. Output past the limit is still dropped, never stored.\n  - A spawn failure still reports `launched: false` with its own error, whatever stop raced it.\n  - A kill error emitted synchronously from inside stopChild() joins that kill.\n  - treeKill: false behaves as today for each single reason.\n- No change to ExecResult's shape or to the error shapes.\n\nTests, in packages/llm-client/tests/unit/exec-tree-kill-result.test.ts with the kill held open:\n- overflow, then abort, then close, then release: one kill, ERR_CHILD_PROCESS_STDIO_MAXBUFFER, treeKill carried. The same with the abort sent from onData.\n- overflow, then timeout, then close, then release: the same.\n- overflow, then abort, and the child never closes: settles as overflow once the kill is released.\n- timeout first, then output past maxBuffer: ETIMEDOUT. Abort first, then output past maxBuffer: killed with SIGTERM and no overflow code. One kill each.\nIn packages/hench, beside the existing describeTermination tests: the error of an overflow followed by an abort gives the truncated-output message. If a test there can go through the real exec with a small maxBuffer, prefer that to a hand-built error.\n\nThe new overflow-first tests must fail on the code before this change.\n\nChangeset: extend the existing .changeset/llm-client-await-tree-kills.md with one sentence (read .claude/skills/ndx-release-notes/SKILL.md first); do not add a second file. Its line \"The results are unchanged, except ...\" must stay true."
acceptanceCriteria:
  - "Overflow then abort, and overflow then timeout, each report the overflow code after one kill"
  - "An overflow followed by an abort settles when the kill ends even if the child never closes"
  - "A timeout or abort that came first stays the reported reason when output passes the limit during the kill"
  - "Hench's test gate reports truncated output for an overflow followed by an abort"
  - "Spawn failures and single-reason stops report what they reported before"
  - "The branch's existing llm-client changeset describes the change"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
