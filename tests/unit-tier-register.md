# Unit-tier offender register

Unit test files that broke the unit-tier rule when it began to be enforced,
and what each one does. The rule: a test under `tests/unit/` does no I/O and
no network, so it may not spawn a process, listen on a socket, reach a host
that is not loopback, or await a real sleep. Reading and writing files,
temp directories included, is allowed.

**The policy is in [TESTING.md](../TESTING.md#unit-tier-guard).** The guard,
`tests/unit-tier-guard.mjs`, enforces it while the tests run: a file that is not
listed here fails at the call with a message telling its author to move the
test to `tests/integration/`.

**This register only shrinks.** A listed file that runs every test, passes,
and never does what its row says fails as a stale entry; remove the row.
`tests/e2e/unit-tier-register-policy.test.js` checks the rows: the file must
exist and be a unit test, the reason must come from the fixed set, and each
`spawns-git` row must carry the note `to move to integration`.

| Reason | Means |
|---|---|
| `spawns-git` | Starts `git`, itself or through a helper. The move to `tests/integration/` is deferred, not waived. |
| `spawns-process` | Starts any other process. |
| `listens` | Listens on a TCP, UDP or IPC socket. |
| `network` | Connects to or fetches a host that is not loopback. |
| `sleeps` | Awaits a timer with a delay above 0. |

**Systems** is `all`, or the comma-separated values of `process.platform`
(`linux`, `darwin`, `win32`) where the row applies. A file whose offending
tests skip on some system names only the systems where they run.

Recorded with `node scripts/unit-tier-register.mjs record`, which runs every
unit tier with the guard recording instead of throwing.

## Register

| File | Reason | Systems | Note |
|---|---|---|---|
