---
"@n-dx/lang-kit": patch
---

Internal: the pack contract gains a `testBehaviors` fact kind (`TestBehaviorFact`, `TEST_BEHAVIOR_KINDS`) for test calls that spawn a process, bind a port, use the network, sleep or read the clock, ahead of the sourcevision tests map that reads it.

JavaScript and TypeScript patterns are a data table (`typescriptTestBehaviorPatterns`), applied with `matchTestBehavior`, the same matcher a pack uses. How a JavaScript or TypeScript test replaces a behaviour (stubbed globals, spies and their replacement methods, set system time) is a separate experimental table, `typescriptTestMockPatterns`, outside the pack contract; it also names the calls that make fakes and the server and app factories whose `.listen` really binds. Only undici's and axios's request-making exports are network calls, not `MockAgent` or `isAxiosError`. A third, `typescriptTestTimingPatterns`, also experimental, names each `setTimeout` form's delay argument (a literal `0` or no delay only yields, so it is not a sleep), the calls that start a test body, the hooks and suite calls, and the calls that assert. `typescriptTestMockPatterns` also names fake timers' `toFake` option and the timers it lists, the `now` option that may sit beside it, and `promisify` from `util` with the `child_process` functions (`exec`, `execFile`) it turns into a spawn; the pack contract's table is unchanged.
