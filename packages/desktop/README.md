# @n-dx/desktop

n-dx Desktop macOS beta: a thin Electron shell around the hub-served dashboard.
Private workspace package; see `AGENTS.md` for its boundaries.

```sh
pnpm desktop                       # build, ensure the Electron binary, launch against the live hub
pnpm desktop -- --project <dir>    # also start the hub for <dir> when none is running
```

## Fixture workspace

Try the app against throwaway data instead of your real projects. The fixture
builds everything under one temp dir, sets `NDX_HOME` to `<tmp>/ndx-home` for
every process it starts, and never touches port 3117, `~/.ndx` or a model.

```sh
pnpm --filter @n-dx/core build     # once: the fixture drives the built CLI
pnpm desktop:fixture up [--dir <tmp>] [--port <n>]   # from the repository root
```

`up` creates:

- git repositories `alpha` and `beta`, each initialised with `ndx init` and two seeded tasks;
- alpha's linked worktree `feat/queue`, listed as a workspace of alpha;
- `gamma`, registered and then deleted, so the hub reports it unreachable;
- a hub on a free port, serving all three;
- simulated hench run records: a fresh run in alpha, a fresh run in alpha's `feat/queue` worktree, a stale run in beta (heartbeat older than five minutes, pid alive) and a run in beta that failed minutes ago. A fixture-owned ticker keeps the two fresh heartbeats current; `sleep`-style node processes stand in for the live pids.

It prints the launch line, which has this shape:

```sh
NDX_HOME=<tmp>/ndx-home NDX_DESKTOP_HUB_PORT=<port> pnpm desktop
```

Limits, also printed by `up`: the project server marks a run as started from the
dashboard only while it holds the `ndx work` it spawned, and the hub queues a
request only when dashboard runs fill `hub.maxSessions`. Both need a real agent
run, which the fixture never starts, so its live runs read as terminal-started
and `/api/hub/queue` is an empty queue with `maxSessions` set to 1.

Stop it with the `--dir` that `up` printed:

```sh
pnpm desktop:fixture down --dir <tmp>
```

`down` stops only the pids recorded in `<tmp>/fixture.json` (each re-checked
against its command line) and deletes the temp dir.
