# Hench validation in linked worktrees

Reproduced on macOS 26.6 arm64 with Node 26.14.0 and the Seatbelt backend on 2026-12-14. The planning draft #1184 starts from main at `3901c045b`. Repeat the final checks at the head of #1187, on top of #1186. This is scoped evidence for the mandatory gate.

| Revision | Check | Observation |
| --- | --- | --- |
| Before the stack, during #1107 | Untrusted checkout, detected `npm run test` | About 45 minutes queued and 30 minutes executing before timeout. A tracked file lookup exited 128 inside confinement and succeeded outside it. Several listener setups waited for 120-second deadlines. |
| #1185, `31fe5435c` | Linked worktree, confined `git ls-files --error-unmatch .agents/skills/ndx-graview/SKILL.md` and `git diff HEAD --name-only` | Both exited 0. The grant covers verified metadata. Git writes and protected application files remain restricted. |
| #1186, `294c077d1` | Bind-aware launcher with a denied socket | Before the fix Vitest received no exclusion list. The existing per-profile exclusions now reach the child. No required test was added to that list. |
| #1186 | Host fixture tests | 107 scoped, 14 static-command and 14 startup checks passed. A separate disposable XDG ignore containing `.env` passed the untracked-file case. The static command filter left 34 unrelated tests out. |
| Initial #1187, `1721cb223` | Built `runTestGate`, both Git commands above joined with `&&` | Exit 0, queued 1 ms, ran 34 ms. |
| Initial #1187, `1721cb223` | Same gate, `node node_modules/vitest/vitest.mjs run tests/unit/web-stop-permission.test.js` | Exit 1, queued 1 ms, ran 419 ms. Three required listeners reported `Required loopback fixture unavailable (EPERM)`. A separate confined TCP probe to a documentation address also returned EPERM. |
| Initial #1187, `1721cb223` | Same gate, `node -e 'setTimeout(()=>{},30000)'` with a fixture-only 800 ms deadline | Terminated, queued 0 ms, ran 856 ms. No numeric exit code. |
| Initial #1185 during review | Actual Claude Desktop worktrees | All 13 sampled checkouts had `core.untrackedCache=true` in the worktree config and failed metadata verification. One native tracked-file probe returned 128 despite succeeding on the host. |
| Revised #1185, `e6e11d133` | Desktop compatibility and refusals | All 13 passed verification. In one Claude and one Codex checkout, confined `git ls-files --error-unmatch .agents/skills/ndx-graview/SKILL.md` and `git diff HEAD -- .agents/skills/ndx-graview/SKILL.md` matched the host. The modified-file fixture also checked a nonempty diff. |
| Revised #1187 on #1186, `e53dd3102` | Two scripted vendors × two checkout types × trusted or untrusted × pass or fail | The 16 cases used real confined validation. Linked fixtures now include the desktop worktree setting. Eight passes completed the task and eight deliberate assertion failures held it. |
| Revised #1187 | Two additional linked checkouts with a refused Git setting | Both vendor paths held completion. The persisted failure reason and `hench show` identified the configuration file, line and blocked key. The private value was absent. |

### What changed after review

The original negative tests wrote literal backslashes and failed Git syntax checks before they could prove the intended policy. The revised tests write and read settings with Git itself. Verified config grants depend on the section, key and value. Unknown settings, unsafe metadata and nonreciprocal registrations still grant no external access. Git failures carry a bounded hint, while an unrelated assertion retains its own reason.

## Reproduction and boundaries

Run `pnpm --filter @n-dx/hench build` and `pnpm --filter @n-dx/hench exec vitest run tests/integration/validation-gate-outcomes.test.ts`. Check that all 18 cases ran. A host without an available backend skips the matrix. The test scripts vendor replies and uses the real CLI lifecycle, trust evaluator, Git, validation slot, confined child, Rex completion decision and saved record. It forces the backend on for repository commands even though the test harness normally turns it off. No live model or account is needed.

The disposable trust store admits `node check.cjs configured` only in trusted cases. The other cases detect `npm run test`, which still runs project code inside confinement. Each admitted child checks the tracked file, a commit diff and refusal to read private Hench configuration. A whole-tree diff that needs to hash protected configuration can still fail. The fixture uses an empty Git global config because the harness's own external synthetic config is also private.

To repeat the linked checks, import `runTestGate` from `packages/hench/dist/tools/test-runner.js` at the checkout root. Pass the table command as `testCommand`, the root as `projectDir`, a nonempty `filesChanged`, and `validationSlot: { projectDir }`. Confirm `resolveSandboxPosture(projectDir).posture` from the built guard reports confined with network none. Use the fixture deadline only for the deliberate timeout. Times vary with load.

Run `pnpm --filter @n-dx/hench exec vitest run tests/unit/tools/test-runner.test.ts tests/integration/test-gate.test.ts tests/integration/gate-holds-completion.test.ts` for the skipped, never-launched, interrupted, queued and failed paths. A missing launch stays inconclusive. A failed or timed-out process remains a failure.

The final scoped run passed 334 Hench checks and 357 root checks including the required startup suites. These counts include the matrix. No full monorepo pass or live vendor parity claim follows from these results. The original required listener still cannot run under this network policy. #1191 (Rex `9a63b049`) tracks isolated fixture access separately. The completed validation change covers timely refusal and accurate reporting, with no new network grants. Linux bubblewrap and Windows were not exercised here.
