# Hench validation in linked worktrees

Reproduced on macOS 26.6 arm64 with Node 26.14.0 and the Seatbelt backend on 2026-12-14. The review stack starts at #1184 on main at `c26aa4ada`. Repeat the final checks at the head of #1187, on top of #1186. This is scoped evidence for the mandatory gate.

| Revision | Check | Observation |
| --- | --- | --- |
| Before the stack, during #1107 | Untrusted checkout, detected `npm run test` | About 45 minutes queued and 30 minutes executing before timeout. A tracked file lookup exited 128 inside confinement and succeeded outside it. Several listener setups waited for 120-second deadlines. |
| #1185, `31fe5435c` | Linked worktree, confined `git ls-files --error-unmatch .agents/skills/ndx-graview/SKILL.md` and `git diff HEAD --name-only` | Both exited 0. The grant covers verified metadata. Git writes and protected application files remain restricted. |
| Initial #1186, `294c077d1` | Bind-aware launcher with a denied socket | Before the fix Vitest received no exclusion list. Once the exclusions reached the child, an incomplete selection could pass. The peer review below caught this. |
| #1186 | Host fixture tests | 107 scoped, 14 static-command and 14 startup checks passed. A separate disposable XDG ignore containing `.env` passed the untracked-file case. The static command filter left 34 unrelated tests out. |
| Initial #1187, `1721cb223` | Built `runTestGate`, both Git commands above joined with `&&` | Exit 0, queued 1 ms, ran 34 ms. |
| Initial #1187, `1721cb223` | Same gate, `node node_modules/vitest/vitest.mjs run tests/unit/web-stop-permission.test.js` | Exit 1, queued 1 ms, ran 419 ms. Three required listeners reported `Required loopback fixture unavailable (EPERM)`. A separate confined TCP probe to a documentation address also returned EPERM. |
| Initial #1187, `1721cb223` | Same gate, `node -e 'setTimeout(()=>{},30000)'` with a fixture-only 800 ms deadline | Terminated, queued 0 ms, ran 856 ms. No numeric exit code. |
| Initial #1185 during review | Actual Claude Desktop worktrees | All 13 sampled checkouts had `core.untrackedCache=true` in the worktree config and failed metadata verification. One native tracked-file probe returned 128 despite succeeding on the host. |
| Revised #1185, `e6e11d133` | Desktop compatibility and refusals | All 13 passed verification. In one Claude and one Codex checkout, confined `git ls-files --error-unmatch .agents/skills/ndx-graview/SKILL.md` and `git diff HEAD -- .agents/skills/ndx-graview/SKILL.md` matched the host. The modified-file fixture also checked a nonempty diff. |
| Revised #1187 on #1186, `e53dd3102` | Two scripted vendors × two checkout types × trusted or untrusted × pass or fail | The 16 cases used real confined validation. Linked fixtures now include the desktop worktree setting. Eight passes completed the task and eight deliberate assertion failures held it. |
| Revised #1187 | Two additional linked checkouts with a refused Git setting | Both vendor paths held completion. The persisted failure reason and `hench show` identified the configuration file, line and blocked key. The private value was absent. |

### Peer review checks

| Check under Seatbelt with network disabled | Result |
| --- | --- |
| Run real `ndx init --no-llm --no-commit` in a disposable repository, then read its linked checkout | Both default merge drivers passed verification. Confined tracked-file lookup and diff succeeded. Customized driver commands and hooks remained blocked. |
| Run the web frame-keys and aggregation-cache files together | Both files ran, 47 tests passed. The blanket server exclusion previously ran only 11. |
| Select the web port and aggregation-cache files | Standalone validation reported the missing port file and ran 36 tests. Required validation failed before starting an incomplete run. |
| Select all web tests through the built gate | The preflight identified 118 server files and two integration files requiring loopback. The command exited 1. Scoped root and Sourcevision socket checks also exited 1. |
| Wrap the port command so the shell returns 0 | The saved verdict was failed with exit 0. Both scripted vendors held Rex completion and displayed the excluded file in `hench show`. |

The bind-aware launcher probes loopback and scans web server tests for direct listeners and the route server helper. A new, unrecognized helper runs its tests by default. Plain filename filters narrow the list. Unrecognized selectors such as globs can conservatively flag the whole profile. A direct Vitest invocation has no implicit network exclusions.

Hench sets `NDX_TEST_GATE_REQUIRED=1` on mandatory commands and retries. A launcher that cannot run required files emits one line per affected profile, for example `test-gate: excluded={"profile":"web","reason":"loopback unavailable","files":["tests/unit/server/port.test.ts"]}`. Hench reads both streams before truncating the output. It stores the full list in `testGate.excluded` and displays a sample of up to three filenames per profile. An exclusion blocks the automatic subset retry. A retry that reports exclusions also fails. Custom runners must report skipped coverage or exit unsuccessfully for Hench to detect it.

### What changed after review

The original negative tests wrote literal backslashes and failed Git syntax checks before they could prove the intended policy. The revised tests write and read settings with Git itself. Verified config grants depend on the section, key and value. Unknown settings, unsafe metadata and nonreciprocal registrations still grant no external access. Git failures carry a bounded hint, while an unrelated assertion retains its own reason.

## Reproduction and boundaries

Run `pnpm --filter @n-dx/hench build` and `pnpm --filter @n-dx/hench exec vitest run tests/integration/validation-gate-outcomes.test.ts`. Check that all 20 cases ran. A host without an available backend skips the matrix. The test scripts vendor replies and uses the real CLI lifecycle, trust evaluator, Git, validation slot, confined child, Rex completion decision and saved record. It forces the backend on for repository commands even though the test harness normally turns it off. No live model or account is needed.

The disposable trust store admits `node check.cjs configured` only in trusted cases. The other cases detect `npm run test`, which still runs project code inside confinement. Each admitted child checks the tracked file, a commit diff and refusal to read private Hench configuration. A whole-tree diff that needs to hash protected configuration can still fail. The fixture uses an empty Git global config because the harness's own external synthetic config is also private.

To repeat the linked checks, import `runTestGate` from `packages/hench/dist/tools/test-runner.js` at the checkout root. Pass the table command as `testCommand`, the root as `projectDir`, a nonempty `filesChanged`, and `validationSlot: { projectDir }`. Confirm `resolveSandboxPosture(projectDir).posture` from the built guard reports confined with network none. Use the fixture deadline only for the deliberate timeout. Times vary with load.

Run `pnpm --filter @n-dx/hench exec vitest run tests/unit/tools/test-runner.test.ts tests/integration/test-gate.test.ts tests/integration/gate-holds-completion.test.ts` for the skipped, never-launched, interrupted, queued and failed paths. A missing launch stays inconclusive. A failed or timed-out process remains a failure.

No full monorepo pass or live vendor parity claim follows from these results. The original required listener still cannot run under this network policy. #1191 (Rex `9a63b049`) tracks isolated fixture access separately. The completed validation change covers timely refusal and accurate reporting, with no new network grants. Linux bubblewrap and Windows were not exercised here.
