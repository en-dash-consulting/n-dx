# @n-dx/desktop

n-dx Desktop beta for macOS and Windows: a thin Electron shell around the
hub-served dashboard. A packaged app carries n-dx itself, with Node.js built
in, so it needs nothing else installed.
Private workspace package; see `AGENTS.md` for its boundaries.

## What the beta is

One window that shows the real dashboard the hub already serves, signed in for
you, with a machine-wide workspace around it:

- a collapsible sidebar listing every repository registered with the hub and
  its linked worktrees, with status;
- a read-only global monitor — Overview, All runs, Attention, Queue — built from
  the hub's project list, its queue and each project's live runs;
- a click on any run lands in that project's dashboard on the run's page.

It is not a second scheduler or PRD store. Starting, stopping, retrying and
approving stay in the project dashboard. Quitting the app leaves the hub,
project servers, MCP sessions and agent runs running.

### New look (preview)

**View > New look (preview)** opens each project on its new pages (`/app/`,
`packages/app`) in the whole window instead of on the dashboard. It is off by
default and remembered. While it is on, the View menu also has **Open the
dashboard**, **Open the new pages** and **Monitor**, since the new pages cover
the sidebar; the project's name in their top bar has a menu with the dashboard
in it too. From the dashboard or the monitor, pressing a project in the sidebar
leads back to its new pages. A project whose n-dx is older than the new pages
opens on the dashboard, and the app says so once.

While it is on, the app also calls you back:

- One notification when a build is ready to try, when one goes wrong or quiet,
  and when an AI is signed out. Pressing it opens that request's page, or, while
  its project is away, as soon as that is back. None
  comes for the page you are looking at, for what was already waiting when the
  app opened, or for a build on another computer. In a narrow window the Guide
  or the whole sidebar can lie over the page: then one comes, and pressing it
  closes them.
  **View > Notifications** turns them off. Turned on again, they leave out every
  build that ended before that.
- The Dock icon shows how many things are listed under "Needs you", over all
  projects. Windows has no such number.
- On a Mac, closing the window keeps the app in the Dock, so it can still call
  you. ⌘Q quits it, and then nothing calls until it is open again.

macOS asks whether to allow notifications when the first one comes. Refused,
the app shows none and no number, and says nothing about it. The app reads each
running project every 15 s and starts none. It keeps no record of what it said.

Rules for changing it:

- Off, nothing about the window changes. `src/main/new-look.ts` picks the page
  and `src/main/view-menu.ts` the menu.
- The page that shows decides the frame, not the setting alone: only an
  answered `/app/` page fills the window. The dashboard, a refusal and every
  setup state keep the strip and the sidebar.
- A drag region counts for the whole window, whatever lies over it. So the
  shell's strip is taken away under the page, and the page waits below the
  window while the monitor shows.
- The page learns its frame from `?chrome=&inset=` (`frameQuery` in
  `src/shared/window-chrome.ts`, read by `packages/app/src/frame.ts`).

## Requirements

**The packaged app** (`package:mac`, `package:win`) needs nothing installed:
it carries the standalone n-dx executable (Node.js and every n-dx package
inside, from `scripts/build-exe.mjs`) and starts the hub with it. macOS 12+
or Windows 10 1809+ (64-bit, x64 or Arm). What n-dx itself drives stays the
user's own: `git` for worktrees, and Claude Code or Codex (or an API key) for
agent runs.

**From source** (`pnpm desktop`):

- macOS or Windows
- Node ≥ 22 and pnpm ≥ 10
- A built checkout of this repository
- An installed `ndx`, n-dx 1.0.0 or later, to register repositories and start
  the hub. See [First run](#first-run) for how the app finds it.

## Install, build, launch, stop, relaunch

From the repository root:

```sh
pnpm install                       # dependencies; never downloads the Electron binary
pnpm build                         # builds every package, desktop included
pnpm desktop                       # builds desktop, fetches Electron if missing, launches
```

The Electron binary (a pinned `45.8.2`) is fetched by `pnpm desktop` on first
launch only, by `packages/desktop/scripts/ensure-electron.mjs`; `pnpm install`
and CI never download it.

`pnpm desktop` finds the per-user hub through `$NDX_HOME/hub.pid` (default
`~/.ndx`, port 3117). It never starts or replaces a hub on its own. It starts
one only when you ask, with **Start Hub…** on the connect screen or:

```sh
pnpm desktop -- --project <dir>    # start the hub for <dir> if none runs, register <dir> if it is new
pnpm desktop -- --hub-port <n>     # look for, or start, a hub on another port
```

Environment: `NDX_BIN` (the `ndx` to use, first in the lookup), `NDX_DESKTOP_PROJECT`,
`NDX_DESKTOP_HUB_PORT`. Only one app instance runs; launching again focuses the
open window.

**Stop** the app with ⌘Q or by closing the window (in the new look on a Mac,
only with ⌘Q). Nothing else stops: the hub
and agent runs keep going. To stop the hub too: `ndx hub stop`.

**Relaunch** with `pnpm desktop` again. The app reconnects to the running hub,
reopens your last repository, worktree, sidebar state and grouping, and signs in again with a fresh single-use link.

## First run

An app opened from Finder does not get your shell's PATH, so `ndx` installed
with nvm, Homebrew or pnpm is not on it. With no hub running, the app looks for
`ndx` in this order:

1. `NDX_BIN`
2. the binary you picked with **Choose ndx…**, remembered between launches
3. the `ndx` built into a packaged Windows app (`resources\ndx\ndx.exe`), run
   from a per-user copy for each app version in `%LOCALAPPDATA%\n-dx Desktop\ndx\`,
   so a running hub never locks the app's folder. It needs no Node.js. Its
   first run unpacks its runtime once, so it is given two minutes.
4. PATH
5. the PATH your login shell sets up (`$SHELL -i -l`, 5 s timeout; not on
   Windows). The app reads only that one line of output and runs nothing from it.

The packaged **Mac** app does none of this: it runs only the `ndx` inside its
own signed bundle. See [The sealed Mac app](#the-sealed-mac-app).

## The sealed Mac app

The packaged Mac app runs n-dx only from inside its signed bundle, so another
program cannot slip its own code into n-dx and use the file access you gave
the app.

- `Contents/MacOS/ndx` runs only the runtime sealed at
  `Contents/Resources/ndx-runtime/`, which the app's signature covers. It
  never unpacks one into `~/Library/Caches/n-dx/runtime`, ignores
  `NDX_EXE_CACHE`, and refuses any script from outside the bundle, so every
  n-dx process under a hub the app starts runs the bundle's code.
- `NDX_BIN`, the saved **Choose ndx…** path, PATH and the login shell never
  choose which `ndx` it runs: a setting any program can edit would undo the
  seal. `NODE_OPTIONS`, `NODE_PATH`, `DYLD_*` and the other variables that make
  Node load other code are removed before it starts.
- Before starting n-dx it checks its own bundle (`codesign --verify --deep
  --strict`, and on a release build that the n-dx team signed it). If a file
  was changed, it starts nothing and says to download the app again.
- A hub started from the app runs from inside it, so the app starts one only
  from an Applications folder. Opened from the disk image, Downloads or
  anywhere else, it offers to move itself there first.
- A hub you started from a terminal with your own `ndx` is joined as before,
  wherever the app is. Use one for n-dx extensions or a custom `graview.bin`:
  the app's `ndx` runs no script from outside the bundle.
- Inside each n-dx process, the app's `ndx` refuses every `import`, `require`
  and worker thread whose file is outside the bundle
  (`ERR_NDX_SEALED_OUTSIDE_RUNTIME`). So language packs installed with
  `ndx sv pack add` are not loaded, and `sv pack add` refuses in the app: Go
  is built in, but Java, PHP, Python and Terraform files get inventory only. Analysis says so once per run; to analyse them, start a hub from a
  terminal with an `ndx` you installed, and the app joins it.

Sealing covers n-dx's own code only. Agent CLIs, git, hooks and a repository's
test commands are your programs, and still run as children of the hub.

One limit: the runtime's marker is a hash, not a signature. A program that can
already write files as you could copy the app's `ndx` elsewhere beside a forged
runtime and marker, and that copy would run other code, but with no more access
than the program already has. The copy inside the signed app cannot be changed
that way.

An installed `ndx` runs under the first `node` beside it or on those paths. The
connect screen then shows one state, each with one next step:

| State | Next step |
|-------|-----------|
| Node.js missing or older than 22 | Install Node.js 22 or later, then Retry |
| `ndx` missing, or it does not run | `npm install -g @n-dx/core`, then Retry, or Choose ndx… |
| `ndx` older than 1.0.0 | `npm install -g @n-dx/core@latest`, then Retry |
| Hub not running | **Start Hub…**: pick a repository folder, and the app runs `ndx start <folder>` |
| Hub recorded but not answering | Retry. The app never starts a second hub |

The app shows these commands for you to run and installs nothing itself. A
running hub older than 1.0.0 (by `GET /api/hub/health`'s `build.version`) gets
a warning in the sidebar with the update command. Its pages stay open.

## Two-repository walkthrough

```sh
ndx start ~/code/repo-a            # starts the hub and registers repo-a
ndx start ~/code/repo-b            # registers repo-b with the same hub
pnpm desktop                       # from the n-dx checkout
```

1. The sidebar lists `repo-a` and `repo-b`, each with a status dot. A repository
   with linked git worktrees shows them beneath it.
2. Click `repo-a`: its dashboard opens on Work → Now. Click `repo-b`: the same
   window switches repositories; each keeps its own sign-in and page.
3. Click a worktree to open `/p/<id>/w/<key>/work` for that checkout.
4. Start a task in `repo-a`'s dashboard (or `ndx work` in a terminal), then open
   **All runs**: the run appears under Running. Click it to land on its live page;
   ⌘[ (Back) returns to All runs.
5. Quit the app (⌘Q) mid-run, relaunch with `pnpm desktop`: the run is still
   going and the monitor shows it again.

## Five-minute manual test

Against two real repositories as above, or against the fixture below.

1. `pnpm desktop`: the window opens on a dashboard, Work → Now, with no sign-in notice.
2. Sidebar: both repositories listed; an unreachable one is marked unavailable, the rest keep working.
3. Click a worktree: the title strip shows `repo · branch` and the dashboard address ends `/w/<key>/work`.
4. **All runs**: running runs, runs with no heartbeat and failures sit under the right headings, none twice. Switch **By repo** and back.
5. Click a run, then Back (⌘[): the same grouping and scroll position return.
6. Toggle the sidebar: the dashboard widens by the sidebar's width and narrows again.
7. In the dashboard's bottom bar choose Light then Dark: the shell follows.
8. Quit with ⌘Q. In a terminal `ndx hub status` still shows the hub; runs keep going. Relaunch and confirm it reconnects.

## Global monitor

The sidebar's Workspace entries are a read-only, machine-wide view of agent runs:

- **Overview** — a card per repository (online or unavailable, worktrees, running and attention counts) and a machine strip: dashboard slots in use, terminal runs, queued, admission.
- **All runs** — Needs attention, Running and Queue, grouped by status or by repository (remembered).
- **Attention** — failed runs from the last hour, runs with no heartbeat (stale or process gone; not failed), and queue entries the hub dropped, with their error.
- **Queue** — the hub's machine-wide queue in FIFO order, with wait time and reason (all slots in use, or paused for low memory).

It polls every 4 s while one of these views shows and every 15 s otherwise, again on window focus and on reconnecting to the hub; a project that fails backs off and shows as unavailable while the rest keep updating. Clicking a run opens `/p/<id>/[w/<key>/]live/task/<taskId>?run=<runId>` (a run without a task: `hench-runs/<runId>`; a queued entry: that worktree's Work page). Back (⌘[) from there returns to the view with its grouping and scroll position. Start, stop, retry and approval stay in the project dashboard.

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

## Smoke test

```sh
pnpm --filter @n-dx/desktop smoke
```

Builds the app, brings up a fixture in its own temp dir, launches the real
Electron window and drives both web contents over Chromium's DevTools protocol
(no extra dependency; Playwright's `_electron` hangs on some machines). It
checks the signed-in landing, the sidebar, worktree switching, All runs and its
groupings, a run deep link and Back, sidebar collapse, the theme link, that
quitting leaves the hub, project servers and fixture processes alive, and that a
relaunch reconnects. Screenshots of each step go to `packages/desktop/smoke-output/`
(gitignored), and the fixture is torn down on success or failure. It runs a
packaged Mac app from `release/<arch>/` with `NDX_DESKTOP_ALLOW_ANY_LOCATION=1`,
which lets an ad-hoc build start a hub outside Applications; a release-signed
build ignores it.

It opens a window, so run it from a desktop session, not from a sandbox or CI.
It is not part of `pnpm test` or CI.

## Security model

- The hub token is read in the main process only. The renderers get a
  single-use nonce link (`POST /api/auth/nonce`, one per top-level dashboard
  load), never the token; neither is logged.
- Every web contents runs with `contextIsolation`, no Node integration and the
  Chromium sandbox. The shell's preload exposes a small allow-listed API, not
  `ipcRenderer`.
- The shell page has no network (`connect-src 'none'`); all of its text is set
  as text, never parsed as markup.
- Navigation and `window.open` are limited to the hub's origin; anything else
  opens in the system browser.
- The app only reads from the hub (plus the nonce request and registering a
  repository you ask for). It has no stop, delete or hand-over call, and
  quitting leaves the hub running. The one exception is a Mac update, which
  restarts a hub running from the app itself, only once nothing runs
  (see Updates).
- Update checks send nothing about you or your projects, and read only the
  allow-listed feed (see Updates).

## Updates

A packaged app checks `https://docs.n-dx.dev/desktop/darwin-<arch>.json` 30
seconds after launch and then daily.

On the Mac the hub runs from inside the app, so replacing the app would break
a hub still running from it. A new version therefore waits for a quiet moment:

1. The app holds new runs: tasks already running finish, nothing new starts,
   and a loop stops after its current task and keeps its place. The sidebar
   says so ("Update ready. Waiting for 2 tasks to finish. New tasks are
   paused.") with **Update now** and **Not now**.
2. Once no run is in progress it downloads the update, or with **Install
   Updates > Ask Me First**, asks first. Nothing is downloaded before then.
3. `ndx hub stop --for-update` writes the hub's queue and signed-in tabs for
   its successor and stops it; the app installs and relaunches, and runs
   `ndx hub start`, which brings back the projects, tabs and queue.

- **Install Updates** (n-dx Desktop menu): **Automatically When Agents Are
  Quiet** (the default) or **Ask Me First**. In ask mode **Later** lets the
  queue go and asks again the next day; a question left unanswered for five
  minutes lets the queue go and leaves **Install Update…** in the menu.
  An unsigned preview has no **Install Updates** choice: it opens the download
  page and you replace the app yourself.
- **Update now** only skips the question; it never stops a running task.
  **Not now** lets the queue go until the next day.
- If no quiet moment comes within an hour, the app lets the queue go and
  tries again six hours later; after three tries it asks whether to pause new
  tasks until the running ones finish, with no time limit.
- A failed check, download or stop, a declined question, or quitting the app
  lets the queue go, and work continues on the current version. If installing
  fails after the hub stopped, the app starts the hub again with its queue.
- A hub started by your own `ndx` (from a terminal) is never held or stopped:
  the app just updates itself. Runs started from a terminal use that
  terminal's `ndx`, so they neither block an update nor are stopped by one.
- An app on a disk image, translocated or outside Applications offers to move
  instead, and nothing happens while the app's own signature check fails.
- Quitting after the download but before the hub stopped first stops the hub
  the same way. If that is refused (something started running), the app quits
  anyway and macOS replaces the app under the running hub; the next launch
  restarts that hub at the next quiet moment.
- **n-dx Desktop > Check for Updates…** always checks and always answers.
  **Check for Updates Automatically** turns the daily checks off. Automatic
  checks that fail, or find no feed, say nothing.
- A source checkout (`pnpm desktop`) never checks.
- Only a Developer ID build can install an update. An ad-hoc (preview) Mac
  build, which Squirrel could never update, takes none of the steps above: on
  **Update** it opens `https://docs.n-dx.dev/desktop/` in your browser and
  holds nothing, pauses no loop, stops no hub and downloads nothing. You
  replace the app yourself: let running work finish, quit, replace it in
  Applications and reopen it promptly. Runs are not promised to survive the
  replacement: the hub keeps the old bundle's runtime path, which the
  replacement deletes, until the reopened app restarts it. It restarts its own hub left running from a replaced bundle
  (after a manual reinstall) at the next quiet moment. The exception is a
  build reading `NDX_DESKTOP_UPDATE_FEED`, which uses the steps above.
- The feed is untrusted: it must point at a `.zip` of this repository's
  `desktop-v<version>` release, and its text is shown as plain text.
- **Trying it locally:**
  1. `pnpm --filter @n-dx/desktop package:mac --arch=arm64 --dir`, then
     `node scripts/package-mac.mjs --arch=arm64 --archive` for a zip.
  2. `node scripts/update-feed.mjs --version=9.9.9 --out=/tmp/feed`; in
     `/tmp/feed/darwin-arm64.json` set `url` to
     `http://127.0.0.1:8000/app-9.9.9.zip`, and copy the zip from step 1 to
     `/tmp/feed/app-9.9.9.zip`.
  3. `python3 -m http.server 8000 --bind 127.0.0.1 -d /tmp/feed`
  4. `NDX_DESKTOP_UPDATE_FEED=http://127.0.0.1:8000/darwin-arm64.json "release/arm64/n-dx Desktop.app/Contents/MacOS/n-dx Desktop"`

  Use a temporary `NDX_HOME` and another hub port, never the live hub on
  3117. The hold, the wait for quiet and the download work; Squirrel then
  refuses the ad-hoc signature, the hold is released, and the app says this
  copy is not signed for release. Only a build that is not release-signed
  reads the variable.

## Known limitations

- macOS and Windows; Linux is planned. Until the first signed release a build
  is unsigned (and on macOS not notarised).
- Windows: a portable zip, no installer. An update opens the new zip in the
  browser, and the user replaces the app's folder with it.
- The Mac app's seal covers n-dx's own code only: agent CLIs, git, hooks and
  a repository's test commands are your programs and run as the hub's
  children. Windows has no equivalent: a portable zip can always be edited by
  your own programs, so a protected Windows install needs an installer into
  Program Files.
- The Mac app's `ndx` runs no n-dx extension or custom `graview.bin` script;
  start a hub with your own `ndx` from a terminal for those.
- The built-in `ndx` is not put on PATH, so a terminal or an MCP client
  outside the app does not see it. `ndx init` run by the app's `ndx` writes
  `ndx` as the MCP command, which then needs an `ndx` on PATH.
- The monitor polls (4 s / 15 s) rather than receiving pushes.
- The monitor is read-only: no start, stop, retry or approval outside a project's
  dashboard, and no global approvals.
- Notifications come only in the new look.
- Dashboard-started runs and queued requests need a real agent run, so the
  fixture and the smoke test cover them only through unit tests.
- A repository whose server stops answering shows as unavailable; the app never
  restarts servers or the hub.
