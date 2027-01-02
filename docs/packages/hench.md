<img src="/hench.png" alt="Hench" width="96" style="float: right; margin: 0 0 1rem 1rem;" />

# Hench

Autonomous agent that picks Rex tasks, builds briefs with codebase context, runs an LLM tool-use loop to implement them, and records everything.

## How It Works

1. **Pick task** — selects the highest-priority pending task (or a specific one via `--task`)
2. **Build brief** — gathers relevant files, acceptance criteria, related code, and SourceVision context
3. **Execute** — runs an LLM tool-use loop with file operations, shell commands, and git
4. **Record** — saves the full run transcript, token usage, and outcome to `.hench/runs/`

## CLI

```sh
hench run .                          # interactive task selection
hench run --auto .                   # highest-priority task
hench run --task=abc123 .            # specific task
hench run --auto --iterations=4 .    # run 4 tasks sequentially
hench run --dry-run .                # preview brief without executing
hench run --model=claude-opus-5-6 .        # override model
hench run --task=abc123 --no-review .      # skip a review the task saved
hench run --task=abc123 --review-mode=pair --reviewer=codex .  # pair review by codex
hench run --task=abc123 --resolve .        # print the settings a run would use
hench config .                       # view workflow configuration
hench config hench.maxTurns 30 .     # edit a config value
hench template list .                # list workflow templates
hench template apply <name> .        # apply a saved template
hench status .                       # show recent runs
hench show <run-id> .                # detailed run transcript
hench runs diagnose <run-id> .       # why a run failed, and what to do next
hench unsaved list .                 # copies kept of files that were unsaved before a run
hench save-points list .             # copies from before a build, and stopped steps set aside
```

Or through the orchestrator:

```sh
ndx work --auto .
ndx work --epic="Auth System" --auto --iterations=2 .
```

## Direct OpenAI API tasks

`n-dx work --provider=api --model=gpt-6.2-astra .` with `llm.vendor=codex`
uses Responses with guarded tools and API credentials. The agent codec admits
`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-sol` and `gpt-6-astra`; it requests encrypted reasoning for stateless
history and resumes output-token exhaustion without executing or replaying calls
from the truncated turn. Truncated compaction summaries remain rejected.

`llm.autoFailover` is off by default. When enabled, the OpenAI-origin run can
consume Codex light, Claude standard and Claude light once each. Each provider
uses its own API credentials; no CLI fallback occurs. Each attempt has a deadline
of two minutes plus `ceil(hench.maxTokens / 10)` seconds, clamped to 10–30 minutes,
including body reads and primary retries. Refusals, malformed output, budget
limits and caller aborts stop the chain; cancellation returns OpenAI and Claude
API tasks to pending with `task_cancelled`. See
[configuration](../guide/configuration.md#llm-vendor) for error rules and limits.

## Settings Saved on a Task

A PRD item can carry a `run` block saying how `ndx work` should run it — written
by the rex MCP tools (`add_item` / `edit_item`), `rex update --run`, or the
dashboard's Prepare task modal; the dashboard's Start Working button also
writes the project defaults onto a task with no block before it starts the
run. Hench applies it.

**Precedence, per setting:** CLI flag > the task's `run` block > `hench.*` >
`llm.*` > the built-in default.

Resolution happens **per task, after selection**, so inside `--loop`,
`--iterations` and `--epic-by-epic` each task runs with its own saved settings
— including a saved `provider`, which chooses the CLI or API loop for that task
alone. An explicit CLI flag applies to every task in the loop.

Model intent is portable, because a task saved under one vendor may be run under
another: the block carries a `tier` (`light` / `standard` / `heavy`) plus
optional exact `models` pins per vendor. On vendor V the agent model resolves as
`--model` > `models[V]` > `tier` > `hench.models.V` > `llm.*` > default, and the
reviewer as `--review-model` > `reviewModels[V]` > `reviewTier` >
`llm.V.reviewModel` / `llm.reviewModel` > the vendor default.

Who reviews follows the same chain: `--review-mode` (`--review` is self,
`--no-review` is off) > the task's `reviewMode` > its `review` > `hench.review.mode`,
and the pair reviewer is `--reviewer` > `reviewVendor` > `hench.review.vendor` >
the executor's other CLI vendor. A saved `reviewVendor` that is the executor's
own vendor is skipped with a warning (that would be self review).

**A saved value that cannot be honoured never stops a run.** It is skipped with
a warning naming the task, and resolution continues down the chain — a model the
active vendor cannot run, a `provider` the vendor has no loop for, a
`review` the resolved provider cannot spawn a reviewer on, a
`permissionMode` outside Claude. A block that fails rex's validator is ignored
whole, with one warning. None of these is a refusal: one task's saved value must
not strand every other task in a loop.

**Turning a saved setting off for one run:** `--no-review` and
`--no-skip-test-gate`. Both resolve as CLI flags, so they outrank the saved
block and `hench.*` alike, and they apply to every task in a loop. `--no-review`
carries the saved `reviewModel` and `reviewOptional` with it. Passing a flag
together with its own negation is an error rather than a guess.

**Previewing it:** `ndx work --task=<id> --resolve .` prints every setting with
the key that supplied it (`task.run` when the saved block won), the task's
`saved` block, and for each setting the saved block won, the `fallback` the
project would have used instead. The `command` it prints is built from flags
alone — saved settings apply to the run but are never written into it, so the
copied command stays correct as the saved block changes.

## Agent Tools

The agent has access to 9 tools during execution:

| Tool | Description |
|------|-------------|
| File read | Read files from the project |
| File write | Create or overwrite files |
| File edit | Make targeted edits to existing files |
| Shell | Execute shell commands (30s timeout) |
| Git | Git operations (status, diff, commit) |
| Search | Grep and glob for code search |
| Rex update | Update task status in the PRD |
| Log | Write to the execution log |
| Subtask | Create subtasks under the current task |

## Security Guardrails

- **Blocked paths** — cannot modify files outside the project directory
- **Allowed commands** — shell commands are restricted to a safe set
- **Timeouts** — 30-second timeout per shell command
- **File size limit** — 1 MB maximum per file write
- **No `.rex/` writes** — agent cannot directly modify PRD files; all mutations go through Rex's store layer

## Configuration

Stored in `.hench/config.json`:

```sh
ndx config hench.provider api .       # api or cli
ndx config hench.maxTurns 30 .        # max tool-use turns per task
ndx config hench.maxTokens 100000 .   # token budget per task
```

## Run Loop Invariants

The multi-iteration run loop (`--auto`, `--loop`, `--iterations=N`) enforces three invariants that prevent wasted work. Any contributor modifying the loop logic should verify all three are preserved. See [`docs/contributing/run-loop-invariants.md`](../contributing/run-loop-invariants.md) for the full reference including concrete correct vs. incorrect examples and the exact code paths.

**I1 — No completed-task re-pick.** `collectCompletedIds()` is called before every `runOne()` call; completed IDs are merged into `combinedExcludedIds` and forwarded to `findNextTask()`. A task that reached `completed` status is never selected again.

**I2 — Force advancement at three attempts.** `createAttemptTracker()` counts per-task runs within one invocation. At `MAX_TASK_ATTEMPTS = 3` the task is added to `forcedExclusionIds` and skipped for the rest of the run. Code: `run.ts:38–70` (tracker) and `run.ts:1206–1213` / `run.ts:1352–1358` (enforcement).

**I3 — Status transition before next selection.** `finalizeRun()` calls `updateCompletedTaskStatus()` (success) or `handleRunFailure()` (failure) before returning to the outer loop. The PRD write is synchronous with `runOne()`, so the next `collectCompletedIds()` call always sees the updated status.

## Completion Waits for the Test Gate

A task is never marked `completed` before hench's full test gate passes. The agent still marks its own task completed — through rex MCP, `rex update` from its shell, or the API loop's `rex_update_status` — but while the run holds the task's claim, rex records that request on the claim (in the git common directory, where no commit can pick it up) instead of writing it. The agent's `git add -A && git commit` therefore cannot carry the status into the work commit.

- **Gate passes:** hench marks the task completed with the agent's resolution type and detail, and only then is the work committed with it. A task lands as one commit holding its work and its completion, in that order. When hench commits the work (the commit prompt), the completion is staged into that commit. When the agent already committed for itself, hench folds the completion into the run's last commit, adding the `N-DX-Status` trailer and `N-DX-Item` if it was missing. The fold amends only a commit this run made, not a merge, on no remote, for no other item, with no git operation in progress; otherwise the completion gets a `chore(prd)` record commit of its own and hench prints why. Nothing is written to the PRD after that commit: a commit is tied to its item by the `N-DX-Item` trailer, never by its SHA stored on the item.
- **Gate fails:** the task is not completed on disk or in any commit. The agent's resolution is kept on the run record (`completionHold`) and in the execution log (`completion_not_applied`) for the retry. Review repairs are committed as their own commit on `autoCommit`, or named as left uncommitted otherwise.

Outside a hench run nothing holds a completion, so interactive MCP use and the rex CLI behave as before. A failed gate's record also carries a failure digest (`testGate.failureDigest`): the FAIL lines, the first assertion blocks and the per-suite summary, taken from the whole output so that a long stream of stderr cannot push them out.

### Scoped gate and flake re-run (opt-in)

Two config templates let a project gate less than its whole suite. Both are absent by default, and a repo without them behaves exactly as before. Set them in `.n-dx.json` so they travel with the repo.

```json
"hench": {
  "testGate": {
    "command": "node scripts/run-all-tests.mjs affected {base}",
    "rerunCommand": "node scripts/run-all-tests.mjs {suites}"
  }
}
```

- **`hench.testGate.command`** replaces the gate command. It outranks `hench.fullTestCommand` and auto-detection. `{base}` becomes the commit the run started from (a hex SHA), so the project can test only what the run changed. A template without `{base}` runs as written. If it has `{base}` and no valid start commit is known, hench runs the command it would have run without the template and records `testGate.scopeFallback`.
- **`hench.testGate.rerunCommand`** applies to unattended runs only (`--auto`, `--yes`, no TTY). When the gate fails and its output names the failed suites, hench runs this command once with `{suites}` replaced by those labels, comma-joined. A pass counts as a gate pass and is recorded as a flake; a failure fails the run. There is no re-run after a timeout, when the output names no failed suites, or on an interactive terminal (which offers rerun/abort/skip instead).

- **`hench.testGate.maxWorkers`** is a positive integer, absent by default. Hench passes it as `NDX_TEST_MAX_WORKERS` to the gate and its re-run, post-task tests, the completion test run and the agent's shell, so the project's vitest configs start at most that many workers. Unset leaves the environment as it was. Use it for test runs the host slot does not cover (the agent's shell, a machine without the slot); for several worktrees gating at once, use `hostSlot`.
- **`hench.testGate.hostSlot`** is a boolean, `false` by default. When `true`, the gate (each attempt and the re-run), the post-task tests and the completion test run each take the host-wide validation slot, so at most one runs per OS user across all hench processes and worktrees. This is the setting for several worktrees on one machine. The timeout starts after admission. An agent's own shell commands are not serialized; bound them with `maxWorkers`. A slot that cannot be taken (an unwritable or full ndx home, a filesystem without hard links) does not skip the tests: the command runs without the slot and a warning names the slot directory and the error. On CLI-provider and API-provider runs alike, Ctrl-C stops a wait and fails the run rather than continuing without a verdict.
- **`NDX_VALIDATION_SLOTS`** (environment, not config) is how many validation runs the host slot admits at once: a whole number from 1 to 64, 1 when unset or empty. Any other value is warned about once and read as 1. It is per machine, so export it in the shell profile every session inherits; hench passes it to its test commands and the vendor CLI session. Run 2 and up each hold a `lane-<k>` subdirectory of the slot directory, and the wait line names every holder. Pair it with `NDX_TEST_MAX_WORKERS` (for example 3 × 4 on 10 cores).

  The slot lives in `<ndx home>/validation-slot/<host>/`, where `<host>` is a hash of the machine id (Linux `/etc/machine-id`, macOS `IOPlatformUUID`, Windows `MachineGuid`; the hostname only when the host has no id source), so a network change that renames the host keeps one slot and hosts sharing a network home never share it. A lookup that times out (10 s) or fails transiently does not fall back to the hostname: that validation runs without the slot with a warning naming the lookup, and the lookup is not run again for 60 s. The command hench runs inside the slot gets `NDX_VALIDATION_SLOT` (the token) and `NDX_VALIDATION_SLOT_DIR` (the directory), so a slot acquire it starts nests instead of waiting. Every command hench confines in its sandbox, the vendor CLI session included, gets `NDX_VALIDATION_SLOT_DIR` alone, resolved on the host: an absolute value is the slot directory to use, so a test run started inside the sandbox needs no machine-id lookup there. A Codex session, which runs in its own sandbox, gets it too unless the sandbox setting is off. A vendor CLI session keeps its environment for its whole life, so its spawn waits for a host lookup still running (up to the 10 s lookup limit, and Ctrl-C stops the wait); if the lookup fails, the session starts without the directory, one warning says so, and its test runs resolve the slot themselves. A waiting run prints `Waiting for the validation slot held by pid <n> in <project> since <time> (<path to holder.json>)` about every 30 s. Only an interrupt stops a wait; there is no maximum wait. A holder whose process and test child have exited is reclaimed automatically, and so is a record naming the waiter's own pid with a token it does not hold, unless its test child is still alive. If a holder died without releasing and the OS gave its pid to an unrelated process (Windows reuses pids within moments), every run on the host waits behind that process. To clear the wedged slot, confirm no ndx test run is active, then delete the `holder.json` named in the message.

**Output-line protocol.** The project's runner tells hench what it did with lines in its output. `scripts/run-all-tests.mjs` emits both:

```
test-gate: selected-suites=root,hench
test-gate: failed-suites=hench
```

Labels are comma-separated. Hench reads the last line of each kind from the whole output. A runner that prints neither line still works: it just gets no suite record and no re-run.

**Run-record fields** (`testGate` in `run.json`):

| Field | Meaning |
|-------|---------|
| `base` | The commit `{base}` was replaced with |
| `suites` | Suites the gate selected (`selected-suites=` line) |
| `scopeFallback` | Why the templated command was not used |
| `flakyRerun` | Suites that failed, then passed on the re-run, each with a one-line `firstFailure`. Present only when the re-run passed |
| `firstAttempt` | The original verdict (command, duration, failed suites, selected suites) when the gate was re-run. After a passing re-run the top-level fields describe the re-run |
| `rerun` | The one re-run: command, suites, `passed`, duration, and `error` when it gave no verdict |
| `rerunSkipped` | Why no re-run happened after a failure (no failed-suites line, unsafe label, no `{suites}` placeholder) |
| `queueMs` | Milliseconds spent waiting for the validation slot, summed over the gate and its re-run. Present only with `hench.testGate.hostSlot` on |
| `executionMs` | Milliseconds the gate and its re-run ran inside the slot. Present only with `hench.testGate.hostSlot` on |

The post-task test record carries the same two fields for its run. `hench show <run-id> .` and the end-of-run output print them as `Validation slot: queued <n>s, ran <n>s`.

### Gate-only retry

When the task's previous run failed *only* at the test gate, retrying it no longer starts an agent session. `ndx work --task=<id>` skips the agent, re-records the held completion, re-runs the gate, and applies the completion on green. All of these must hold, otherwise the normal agent path runs:

- the previous run failed, ran the gate and failed it, and holds a completion (`completionHold`);
- it recorded a start commit and committed work, its last commit is in `HEAD`, and the checkout is on the same branch;
- the working tree has nothing dirty beyond PRD bookkeeping and hench artifacts;
- the previous run was not itself a gate-only retry. This is the loop guard: a second gate failure is probably real, so the agent gets to fix it.

The gate diffs from the oldest start commit of the task's runs that is still in `HEAD`, so earlier attempts' work is covered. The run record carries `gateOnlyRetry` (`sourceRunId`, `base`, `commits`). **Review inheritance:** if the source run's review passed with no unrepaired must-fix findings and `HEAD` is still the commit it ended on, the review is copied to the new run with `review.inheritedFrom` set to the source run id. Otherwise review runs as usual.

### Read-only refusal after prior commits

`isReadOnlyRefusal` no longer fires when earlier attempts already committed the task's files. Without this, a retry of committed work hit the refusal and re-spawned the agent cold. When it is suppressed, the rejection names the earlier runs and the two ways forward (retry for a gate-only run, or `ndx rex update <id> --status=completed` after verifying), and diagnostics record `read_only_refusal_suppressed`. If the files are not found in earlier commits, or the earlier start commit cannot be resolved, the refusal fires as before.

### Scoped checks inside a run

The agent brief and the in-hench reviewer are told that the test gate runs after them and CI runs everything, so they run only scoped checks (the package or test files for the diff) and say what they did not run.

## Stuck Detection

If a task fails repeatedly (default threshold: 3 consecutive failures including completion rejections), stuck detection kicks in and moves to the next task. This prevents infinite loops on unfixable tasks.

## Run Records

Each run is saved to `.hench/runs/<run-id>/`:

- `run.json` — metadata, outcome, token usage
- `transcript.jsonl` — full conversation transcript
- `brief.md` — the brief that was sent to the LLM

Two fields on `run.json` say which model ran and why:

- **`weight`** — the tier of the model actually used: `light`, `standard`,
  `heavy`, or `custom` for a model in no tier this project can reach. Not the
  tier `agent.execute` routes to, which is what it recorded before 0.9.0: every
  record said `standard`, including runs an explicit `--model`, a
  `hench.models` pin or a task's saved block had put on the heavy-tier model,
  and `ndx usage` priced them accordingly.
- **`modelSource`** — the setting that chose the model (`cli-flag`,
  `task.run.tier`, `task.run.models`, `hench.models.<vendor>`, an `llm.*` key,
  `vendor-default`), in the same vocabulary `ndx work --resolve` reports. It
  answers "why did this run use that model" without re-deriving the chain
  against config that may since have changed.

### Runs over unsaved files

`--keep-unsaved` starts over uncommitted files and commits none of them. Before
anything else it copies each one, as it is in the folder and as it is staged, to
`<git common dir>/ndx/unsaved/<run-id>/`. Only you can read that folder, and it
is in no commit or ref. Files git ignores are not copied, because they can hold
passwords.

- The run fails and names the file when one of them is not as it was, also when
  a commit hook changed it during a commit that went through. A loop ends there.
- A file whose permissions alone changed gets its old ones back. The run says so
  and stays completed.
- A run that ends without its commit unstages its own work; its files stay. A
  version or a permission that was staged while it ran, also by a commit hook,
  and is neither in the last commit nor in the file stays staged: the run names
  the file, and a loop ends there. A file that a commit hook changed in n-dx's
  commit is brought up to date instead. A `git rm --cached` made while it ran is
  undone without a word: the file is there, so nothing is lost.
- While somebody is in the middle of a merge, a rebase, a cherry-pick or the
  like, or the index got conflicts since the start, n-dx commits nothing, the run
  fails, and git's index stays as it is: the next commit takes what is in it. The
  run says to look at what is staged first, and names files that were unsaved or
  ignored before and are staged now. `git merge --squash` and a clean
  `git cherry-pick --no-commit` leave nothing open, so what they staged is
  unstaged like the run's own work; the files stay.
- When somebody makes a new commit while a hook of n-dx's commit runs, or amends
  n-dx's or makes it again, every commit stays as it is, and the run fails when
  one holds a file that was unsaved or ignored before. A hook that amends n-dx's
  commit counts as somebody. One that stashes, or resets to where it is, does
  not. Git's reflog says so; without one, only a commit that follows n-dx's is
  recognized.
- A file of the build that holds the same as one that was unsaved stops the run
  before its commit. The run fails and names both files, and its work stays in
  the folder. Save the original in git first; then commit the build's work as
  well, or set it aside and build again. When the agent committed such a copy
  itself, the run fails and names the commit. Content git had before the run
  does not count. A copy is known whatever git does to the line ends of either
  name. The run record has `unsavedRefusal` then, with the code
  `unsaved-draft-copied` and each copy's `path`, `copyOf` and, when it is in a
  commit, `commit`.
- n-dx looks at what its commit would hold after the `pre-commit` hooks and
  before git makes it. What a hook added of a file that was unsaved or ignored,
  also under another name, is taken out, and the run says so. A tracked file that
  got such content is committed as n-dx had it before the hook. A copy the build
  itself made is in none of n-dx's commits, also not in the one of a review's
  repairs or in the one `hench.commitMsgTimeoutMs` makes: git gets no such commit.
- When a hook staged such a version and no file holds it any more, n-dx does not
  commit: the run fails and names it. It stays staged where nothing else was
  staged of that file, or above or below its path. Otherwise what you staged
  stays, and the message has the command that shows the hook's version,
  `git cat-file -p <object>`; git keeps it for a while. The run record lists each
  version that did not stay staged in `hookVersions`, with its `path` and
  `object`, also when a later commit went through and the run is completed. The
  run also fails without a commit when n-dx cannot finish that look, unless a
  later commit of its work goes through.
- A file git ignored before the run is never committed, and what it held at the
  start is not committed under another name either: the run fails and names it,
  also when it is only staged and no longer in the folder.
  When the agent committed one itself, the run fails and names the commit, also
  when a later commit took it out again. Content the last commit before the run
  held does not count, but content only an older one held does. Content of under
  four characters, or `true`, `false` or `null`, does not count.
- The files in a folder git ignores as a whole count too, those of submodules
  included. For them content an older commit held does not count either: an
  output folder is often from an older version. Not read are `node_modules`,
  `site-packages` and folders that are git repositories of their own.
- A link git ignores, by itself or in such a folder, counts by its own text and
  by what the file it leads to holds, as that file would in its place, also when
  the file is outside the project. Not read is a link to a folder or to anything
  else that is no regular file. Not counted is a link to a file of the project
  that git does not ignore: that file has its own rules.
- n-dx lists up to 200,000 files in those folders and reads the smallest first,
  up to 16 MB each and 256 MB in all. A larger one is compared when something the
  project would commit has its size, as long as it is as it was. A folder or file
  that could not be read, listed to the end or compared is named, also as
  `ignoredUnchecked` on the run record, each with its `path` and `why`
  (`unreadable`, `too-many` or `changed`). The run goes on.
- That goes by what each of those files held at the start, also when it was
  moved, changed or deleted since. So a page the build writes and copies to
  `dist` is no copy of anything. A file that an earlier build left in `dist` can
  be: delete it there, then commit the build's work or build again.
- Right before a `pre-commit` hook runs, what ignored files hold by then counts
  as well, for that commit alone and except for what the commit has anyway.
- Not recognized under another name: what an ignored file got while the build
  ran, other than by such a hook, and a copy that was changed. Nor is what an
  unsaved file gets while a commit hook runs, when that hook then copies it: the
  copy is committed, and the run fails and names the unsaved file, but not the
  copy. A new file is committed when the build adds it although git's ignore rules name it. Look at
  a build's commit before you share it.
- Commits on other branches, tags and refs made during the run are read too, by
  what they hold: one that holds what a file held that was unsaved or ignored
  fails the run, which names it. A deletion or a changed mode there is not
  recognized, nor a commit no branch, tag or ref leads to. What was committed
  before the run does not count, also when it is merged, pulled or rebased.
- A copy of an ignored file under a name for which `.gitattributes` has another
  filter is not recognized once it is committed. Of a file in an ignored folder,
  and of one that changed since the start, no copy behind a filter is.
- Files git ignores are not copied, because they can hold passwords. One that
  changed or is gone at the end is named, and so is an ignored folder that is
  gone. A change inside an ignored folder that is still there goes unnoticed.
  The same holds for a file you took out of git and ignored, once it differs
  from the last commit: only its removal from git is kept.
- The run does not start when a file cannot be read or copied
  (`unsaved-unreadable` in `--resolve`), when the disk has no room for the copy
  (`unsaved-no-room`), or when an unsaved folder is a git repository of its own,
  a submodule included: its branches, stash and ignored files could not all be
  kept (`unsaved-repository`). Nor does it start in a folder that is not in a git
  repository (`unsaved-no-git`).
- The run counts toward `guard.maxConcurrentProcesses` from before the copy is
  made, also while it waits for free memory.

Ctrl-C ends such a run without a question, and nothing is reverted. The first
one stops the AI and git, waits for both, and then unstages the run's work and
checks the files. The second one ends the AI at once, and a second later what a
commit hook left running, and leaves that clean-up five seconds. The third one
ends n-dx immediately. `SIGTERM` and a terminal that closes count as the first
one, and the second follows by itself after 30 seconds. When it ends without the
clean-up, it says that what the build staged may still be staged, and that its
last commit can hold files of yours when it had not taken them out yet.
`ndx work` says so too when something else killed the run.

The copy goes away when every file is as it was at the end. Otherwise it stays
until you are done with it, also after later runs:

```sh
hench unsaved list .                              # which copies there are, and what changed
hench unsaved put-back <run-id> --path=src/a.ts . # one file; leave --path out for all
hench unsaved done <run-id> .                     # delete the copy; --yes outside a terminal
```

`put-back` restores the content, mode and staged version, and first keeps what
stands there under `replaced/` in the same copy, with every staged version it
takes the place of when a file has become a folder or the reverse. When one of
those cannot be kept, the file is not put back. A file you had not staged is
not staged afterwards either, and `newer` names the files the project got
another version of since: a commit of yours would undo that one. `list` and
`done` say how much is under `replaced/`, which `done` deletes too. A file you
took out of git and ignored is not in the copy, so nobody can tell whether it is
as it was: `list` and `put-back` say so, and name it under `notKept`. Each
command takes `--format=json`, where a refusal is an answer too, as for save
points below. None runs while a build starts, runs or cleans up in the folder,
or in another project of the same checkout. Nor does a build start there while
`put-back` or `done` is at work. A copy is used only in the worktree it was made
in, which may be moved or renamed.
`put-back` does not run during a merge, a rebase or the like either: the next
commit would settle a conflict nobody looked at.

The desktop app saves files somebody added with three more. They read which
files as JSON from the standard input, `{"files": [{"path", "fingerprint"}]}`:

```sh
hench unsaved files --format=json .          # what can be saved, with a fingerprint of each; reads no input
hench unsaved save --format=json .           # one commit with these files alone, in your name
hench unsaved put-mine-back --format=json .  # your version, after a commit hook changed a file
```

`save` runs the project's commit hooks and commits exactly what the fingerprints
are of. What a hook adds beside these files is left out of the commit. When a
hook refuses or changes one of them, nothing is committed: the refusal has the
new fingerprint and, as `mine`, what `put-mine-back` needs. Name `mine` too when
you save the changed version, and it is kept if a hook changes that again. `save`
also refuses a file that changed since, is ignored, is gone or is in a repository
of its own, a folder where a build runs or a merge is half done, and git without
your name. With an `index.lock` that stays for five seconds it answers
`git-locked` with the path of that file, and nothing is committed. A file with another version staged needs
that version's `staged` from the refusal. So does one you took out with
`git rm --cached`, whose refusal is `taken-out` and `staged` is `deleted`. What
else is staged or unsaved stays as it was.

The commit is called `chore: save <file>`, or `chore: save 2 files` with the
list below. The first line has at most 72 characters and no other more than 100.
When `commit-msg` or `prepare-commit-msg` still refuses it, the code is
`hook-words`; `hook-refused` is the `pre-commit` hook. A hook set in git's
configuration and a failed signature are `failed`. Once git made the commit, the files are saved,
whatever git or a later hook reports. Your index has them before the project's
own `post-commit` hook runs, whose output is dropped. What you stage or commit
while the hooks run stays. `commit` in the answer is the id of this commit, or
`null` when the newest commit had the files already.

### Save points

A save point is a copy of every unsaved file of the project, made before a
build. What a build then leaves unsaved when it is stopped can be set aside in a
save point of its own, and brought back:

```sh
hench save-points save --for=<request-id> .      # keep a copy; prints its id
hench save-points set-aside <id> --run=<run-id> . # take what the step left out of the folder
hench save-points bring-back <id> .              # put what was set aside in it again
hench save-points list --for=<request-id> .
hench save-points delete <id> --yes .
```

They are plain files in `<git common dir>/ndx/save-points/` that only you can
read, in no commit or ref, so no push takes them along. Making one changes
nothing. Files git ignores are not in it, and git repositories inside the project
are not either: `notHeld` names those. Every file is read, so one that git calls
unchanged only because a filter leaves its difference out, as for notebook
outputs, is in it too. Not so when only the line ends differ, or for Git LFS: git
can write such a file again. Setting aside and bringing back can then give a
file of the step's the line ends git writes there.

- Every file that had nothing unsaved at the save point and has now counts as
  the step's, also when you changed it meanwhile. The answer lists all of them,
  and under `unnamed` those the AI is not recorded to have edited: yours, or
  what a command it ran wrote.
- They go back to what the newest commit has. Commits stay, and so do your own
  unsaved files, ignored files and what the build recorded in the plan.
- It is all or nothing. When one of your own unsaved files is different now, a
  repository inside the project changed, another file is in the way, git is in
  the middle of a merge or the like, or a build runs, nothing is changed.
- Before it says that it worked, each of your unsaved files is looked at on the
  disk once more: name, content, kind, permission bits and what is staged. When
  one is not as it was, it is named and all is put back. Your version is still
  in the save point. The same when something was edited, staged or committed
  meanwhile. A file somebody changed after it had moved stays as they have it,
  and is named; the version that was moved is in the save point the refusal
  names.
- When the step only staged your files, as `git add -A` does, what you had staged
  is staged again. Bringing back stages them as the step did.
- What was staged of a file of yours before the step does not come back once the
  file was committed.
- Files the step wrote and made git ignore, such as `node_modules/`, are named,
  not copied, and nothing is changed: move or delete them first. A new folder
  that ignores itself, as pytest makes for its cache, stays where it is.
- A file the step stopped tracking and made git ignore (`git rm --cached`) goes
  back to being tracked, with the edit you had in it. One you had stopped
  tracking yourself before the step stays out of git. Either way the file is not
  written to, and when it no longer holds what it held, nothing is changed and it
  is named.
- A save point is of one project folder. In another one of the same repository it
  is refused with `other-folder`, also in a new worktree that has the name of a
  removed one. A worktree that was moved or renamed keeps its save points.
- When git would drop something you staged, because a file takes the place of a
  folder or the reverse, nothing is changed and the staged files are named.
- Bringing back needs each file of the step's as setting aside left it. A file of
  yours that the step only staged, and that you changed or staged since, stays
  as you have it and is named under `kept`.
- After a crash halfway, the same command or the opposite one finishes it, and
  until then no new save point is made (`half-done`). When files changed since
  the crash, only bringing back works: files that are neither as the step left
  them nor as before it stay as they are, under `kept`.
- Asked again when it is done, either gives the same answer. What you changed
  after a step was set aside is not taken for the step's.
- The newest 20 save points from before a build are kept. What was set aside is
  never deleted by itself, and neither is the save point from before it.

With `--format=json` a refusal is an answer too: `ok: false`, a `code`, a
sentence in `said` and the `files`; the exit code is 1.

### Run verdict

A run that ends in any status other than completed gets a `diagnosis`: a
verdict from fixed rules over the record, its events and its review report,
with no model call. `hench runs diagnose <run-id> [--format=json]` prints it.
A record still at `running` whose process is gone (`check-runs` verdict
`orphaned`) is classified as ending it would record it: `failed`, with the
run-end error. Nothing is saved; a completed run, or a running one whose
process may be alive, is refused.

| Class | Signal | First action |
|-------|--------|--------------|
| `test-gate-new` | The gate's failure digest names a file the run changed; an absolute digest path under the run's worktree is read repo-relative | Follow-up run with the digest, then re-run |
| `test-gate-preexisting` | The digest names only files the run did not change. No baseline runs, so the verdict says the failure is in tests the run did not edit and was not checked on main; it never asserts the failure predates the run | Run the failing tests on main |
| `completion-held` | `completionHold` with outcome `not-applied` (`applied` and `bypassed` are not holds), or `gateOnlyRetry` | `--fresh`, or fix by hand and verify |
| `completion-held` | The completion gate refused on uncommitted work; outranks every rule but `claim-lost` | Commit or discard the uncommitted paths, then verify |
| `review-blocked` | The review left a must-fix finding unrepaired | Follow-up run with the findings |
| `claim-lost` | `claimLost`: another worktree took the task. A `readOnlyRefusal` (the forked attempt made no edits and the task re-ran cold) is never a class; it is one evidence line on the class the rest of the record gives | Release the claim, then re-run |
| `budget-timeout` | `budget_exceeded`, `timeout`, or a brief too large for the context window | Split the task, or raise its tier |
| `vendor-transient` | `error_transient`, or an auth, rate-limit (a CLI session limit included) or transient failure, read from failure events or from `run.error`, so it fires with the event pipeline off | Retry later; for auth, re-authenticate the vendor CLI and re-run. Under hench's sandbox (`vendorCliSandbox: confined`) an auth failure is a login the confined CLI cannot read: set `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or run with `NDX_SANDBOX=off`. An auth failure leaves the task pending, not deferred |
| `no-changes` | The agent made at least one tool call, and made no commits or changed only PRD files. A run that dies before its first tool call is not `no-changes` | Tighten the done-when |
| `unclassified` | None of the above; never guessed | Read the run log |

`attempt` counts the task's finished runs that did not complete, capped at 2. On
the second attempt the verdict drops every re-run action and leads with a
follow-up fix or a split. The verdict's summary is written as the task's
`failureReason` when it has none, or when its current one is an earlier run's
verdict, so the next brief names the latest cause. A reason a person or the
agent wrote is kept. The dashboard shows the
verdict on the task page behind the `hench.runVerdict` toggle, on by default.

### Queue plan

`ndx work --plan-queue [--format=json] .` groups a v2 PRD's ready tasks into
lanes that can run side by side, from fixed rules with no model call. It starts
no run, takes no claim and writes no file.

- A lane holds 1 to 3 tasks of one change, each of effective tier light or
  standard (the task's saved `run.tier`, else its change's, else the tier
  `agent.execute` routes to). A task blocked only by tasks of its own lane runs
  after them.
- Lanes offered together come from changes whose `touches` do not overlap. A
  change with no `touches` never shares the plan with another lane.
- Tasks tagged `review-critical`, `migration` or `cross-package`, on the task
  or its change, are left out: run them on their own.
- At most `guard.maxConcurrentProcesses` minus the runs active now are offered.
  Live runs are counted in every worktree `git worktree list` names for the
  repository, since their lanes share the machine; outside a repository, or when
  git fails, only this worktree is counted and the summary says so. The run
  limiter itself still counts per worktree.

A lane's command runs its tasks one after another. Lane 1 runs in the current
checkout (`ndx work --task=a --auto . && ndx work --task=b --auto .`); **each
later lane runs in a worktree of its own**, because two lanes in one checkout
collide, the later one meeting the earlier one's uncommitted edits. Its command
adds that worktree first and every step targets it:
`git -C "<here>" worktree add -b ndx/track-<id> "<main>-worktrees/track-<id>" && ndx work --task=c --auto "<that path>"`,
where `<id>` is the first 8 characters of the change id, `<main>` the main
checkout and `<here>` the checkout the plan was made in, so the command does
the same whichever terminal it is pasted into.
When the branch already exists the add uses it, and when a worktree already has
it (a past plan's) the command runs there with no add; this checkout is never
reused. A track worktree deleted by hand rather than with `git worktree remove`
is not reused: git still lists it, so the command runs
`git worktree remove --force "<that path>"` before adding it again. Only the
entries in the track's way are removed, never a repository-wide prune, so a
worktree whose directory is only away (an unmounted volume) keeps its entry.
A worktree is named only where its base holds the change as this checkout
reads it: the change's folder must be committed at HEAD (a change captured and
not committed yet would fail with `Task not found` in a worktree cut from
HEAD), and an existing `ndx/track-<id>` branch, added or reused, must contain
this checkout's HEAD (a past plan's branch may lack tasks added since). While a
run is live in a change's track worktree, the change is kept out of every
track, with that reason, until the run ends. A path a double-quoted shell word
would not keep intact (one holding `"`, `$`, a backtick, `%` or `!`) is never
put in a command. While a run is live in this worktree, lane 1 gets a worktree
of its own too. Outside a repository no worktree can be named, nor for such a
path or base, so such a lane's command targets `.` and must be pasted into a
worktree by hand. The summary, each such lane's text block and Live's Ready
next say which. An explicit
`--task` ignores blockers, and a run can exit 0 without completing its task (a
transient vendor error), so the step for a blocked task adds
`--require-unblocked`: it refuses to start while any blocker is not completed.
The JSON has
`lanes [{command, changeId, ownWorktree, worktree?, tasks [{id, title, reason}]}]`
(`ownWorktree` is true for every lane after the first, and for lane 1 while a
run is live in this worktree; such a lane's `worktree` is `{path, branch, setup, stale?}`,
`setup` one of `new`, `add` or `reuse`, `stale` the listed entries the command removes first), `excluded
[{id, title, reason}]`, `activeRuns`, `activeRunsByWorktree [{path, runs}]`,
`runLimit` and `summary`; every ready task
appears once, with its reason. Live shows the plan as Ready next behind the
`hench.readyNext` toggle, on by default.
