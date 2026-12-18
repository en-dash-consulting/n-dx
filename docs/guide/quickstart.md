# Quickstart

![En-d-Rex](../../documentation/n-d-rex.png)

Go from an empty project to a finished, applied change in about ten minutes, all from a terminal.
You install n-dx, initialize the project, write one change, let the agent build it, apply it, and
open the dashboard.

Every screenshot on this page comes from a real run of n-dx 1.0.1 against a small example project,
`notes` (one module and one test), with `claude-haiku-5-5` as the model. Everything it ran, one
agent run and one analysis, cost a few cents.

::: tip Onboarding an existing repo?
This guide assumes a **new or nearly empty project**. If you are adding n-dx to a codebase with real
history, follow [Existing project onboarding](./existing-project). It adds a read-only analysis
pass and a triage step before anything is planned.
:::

::: tip Prefer the browser?
The same loop, screen by screen, is in the [Dashboard Walkthrough](./dashboard-walkthrough). Each
step below names its dashboard equivalent.
:::

## Prerequisites

- **Node.js 22 or later.** Check with `node --version`.
- **git.** n-dx records the agent's work as commits.
- **One LLM vendor you can sign in to.** The default is the Claude Code CLI on its own login: install
  it and run `claude login` once. API keys, Codex, Gemini and local models are covered in
  [Keys and Tokens](./keys-and-tokens).

You do not need pnpm unless you prefer it to npm.

## 1. Install

```sh
npm install -g @n-dx/core
ndx --version
```

This puts `ndx` (and its long form `n-dx`) on your `PATH`, along with the `rex`, `hench` and
`sourcevision` commands it uses underneath. `ndx --version` should print the version you just
installed.

::: details Other package managers
```sh
# pnpm (equivalent; preferred if you already use pnpm)
pnpm add -g @n-dx/core

# yarn (best-effort — not part of our tested path)
yarn global add @n-dx/core
```
:::

Prefer not to install globally? Run one-off with `npx -p @n-dx/core ndx <command>`
(the `-p @n-dx/core ndx` form is required — bare `npx @n-dx/core` does not work).
[Getting Started](./getting-started#installation) has the full set of install paths.

## 2. Initialize

In your project folder, run:

```sh
ndx init .
```

`ndx init` asks two questions: which **LLM provider** runs the agent (Claude, Codex, Google or
Local), and which **model** to use. If the folder is not a git repository yet, it also offers to
create one. To skip the questions, answer them with flags. This is the run used for this guide:

![ndx init with the provider and model given as flags](/cli/q-init.png)

What the summary tells you:

- **`.ndx/sourcevision/`, `.ndx/rex/`, `.ndx/hench/` created.** These are n-dx's three state
  folders: code analysis, the PRD (your requirements and the changes to them), and the agent's
  configuration and run history. [PRD Storage Layout](./prd-storage) describes the PRD folders.
- **LLM configuration.** The provider and model are saved in `.ndx/config.json`, which is tracked by
  git so your team shares them. Change them later with `ndx config` or the dashboard's
  [Robot Wrangler](./dashboard-walkthrough#_4-choose-the-vendor-and-the-model). A small model is
  plenty for small, well-described changes; see [Configuration](./configuration#llm-vendor).
- **Assistant surfaces.** n-dx writes instruction files, skills and MCP registration for Claude
  Code (`CLAUDE.md`, `.claude/skills/`, `.mcp.json`) and Codex (`AGENTS.md`, `.agents/skills/`,
  `.codex/config.toml`). Use `--claude-only` or `--codex-only` to provision one assistant. See
  [Assistant Surfaces](./getting-started#assistant-surfaces) and the [Skills Reference](./skills).
- **Committed N init files (chore: n-dx init).** Init commits exactly the paths it created or
  changed, under your git identity. Pass `--no-commit` to review them first.
- **Repository config: matches the defaults (nothing to trust).** n-dx compares the repository's
  execution settings (command allowlist, test command, MCP servers) with the ones you have accepted
  on this machine. A fresh project has nothing to review. A cloned repository with its own settings
  asks you to [trust them](./dashboard-walkthrough#_3-trust-the-configuration) first.

Init also extends `.gitignore` with n-dx's runtime paths: run logs, locks, caches, the dashboard's
PID files and `.ndx/config.local.json`, the untracked file for machine-local settings. You do not
need to add them by hand. [.gitignore for ndx projects](./gitignore) explains what each kind of path
holds.

::: tip Starting from an empty folder?
When the folder is not inside a repository, init offers to run `git init`. Without one,
auto-commit, pair programming and the agent's run loop stay off. Answer the prompt, or pass `--git`
or `--no-git` (required for scripted runs, which have no prompt).

You can also skip the terminal: `ndx start .` in an empty folder serves a
[setup wizard](./dashboard-walkthrough#the-setup-wizard) with the same questions.
:::

::: tip Already initialized?
Running `ndx init` again is safe. It detects existing assistant surfaces and reuses them. If only
one assistant's artifacts exist, re-init skips the other unless you ask for it.
:::

All init options are in the [Commands Reference](./commands#init).

## 3. Write a change

Everything new enters n-dx as a **change**: a request to alter the product, filed in the **Inbox**.
The agent works on changes; once a change is done and applied, it becomes part of the product's
requirements. [The PRD](./concepts/) explains the two layers.

The quickest form takes a one-line title:

```sh
ndx add "Add deleteNote(index)" .
```

A title alone leaves the agent guessing, though. Manual mode takes a description and a **done-when**
criterion too, which is what lets a small model finish in one run. It makes no model call:

![ndx add change with a description and a done-when criterion](/cli/q-add.png)

What the output tells you:

- **ID.** The change's full id. Commands that pick one change, such as
  `ndx work --task=<id>`, need this full id; the 8-character short form the dashboard shows is not
  enough.
- **Placement: Inbox (needs placement).** Every change starts in the Inbox. This project has no
  product map yet, so there is nothing to place it on, and it can run from the Inbox. Once a
  project has a map (the first applied change creates one, in [step 5](#_5-check-progress-and-apply)),
  a change runs only after it is placed. Record a placement with
  `rex change place <id> --target=<capability>`; [Changes and apply](./concepts/changes-and-apply)
  explains placement and relations.

The change is a Markdown file, `.ndx/rex/changes/inbox/add-deletenote-index/index.md`. Its intent is
plain text in the frontmatter, so you can edit it in any editor:

```yaml
---
id: "98101221-81e5-4da3-a58d-218dfa4d1c4e"
type: "change"
title: "Add deleteNote(index)"
slug: "add-deletenote-index"
intent: "Export deleteNote(index) from src/notes.js: remove the note at that position and return its text. Add a node:test case."
acceptanceCriteria:
  - "deleteNote is exported and npm test passes"
---
```

Tool state, such as status and timestamps, lives beside it in `state.yaml`; see
[Intent in Markdown, state in state.yaml](./prd-storage#intent-in-markdown-state-in-state-yaml).
Other ways in are `--file=<path>` for a list of ideas, standard input, and the `/ndx-capture` skill
inside your assistant. All of them are in the [Commands Reference](./commands#add).

In the dashboard this is [step 6, Write the ticket](./dashboard-walkthrough#_6-write-the-ticket).

::: tip Just want to try it?
`ndx install-sample .` writes a small disposable web app to `sample-app/` with a change of two
ready-made tasks, a counter bug and a dark mode, so you can try `ndx work` on something
throwaway. `ndx destroy-sample .` removes both again.
:::

::: info v1 projects
`ndx init` creates a v2 project. On a v1 project, one that has not yet run `ndx migrate`, `ndx add`
asks the configured LLM to draft a proposal of epics, features and tasks, and you accept it into
`.rex/prd_tree/`: press `y` to accept everything, or pick items by number.
:::

## 4. Let the agent build it

```sh
ndx work --auto .
```

`ndx work` picks the highest-priority change or task that is ready, builds a brief from it and the
codebase analysis, and runs your vendor's CLI in a tool-use loop until the work is done. It then
runs the project's tests (the **validation gate**), commits the work, and marks the task completed.
`--auto` makes the run **unattended**: it picks the task and confirms its own commits.

Before the run, n-dx commits any pending PRD files on its own ("Committed 2 n-dx planning file(s)").
It refuses to start if anything else in the working tree is uncommitted, so the agent's commit
holds only its own work; see [Run refused: uncommitted files](./dashboard-failures#run-refused-uncommitted-files).

### On Windows: unattended runs need a sandbox

An unattended run executes the agent's commands inside an OS sandbox, and Windows has none, so
`--auto` is refused there. The refusal lists your choices:

![ndx work --auto refused on Windows](/cli/q-work-refused.png)

1. **Run attended.** Leave out `--auto` (and `--loop`, `--epic-by-epic`) and stay with the run.
2. **Turn the sandbox off for this project on this machine:** `ndx config sandbox.mode off .`.
   This writes the untracked `.ndx/config.local.json`, and the agent's commands then run with your
   full user permissions.
3. **Turn it off for one command:** set `NDX_SANDBOX=off` in that command's environment.

[Run refused: no sandbox](./dashboard-failures#run-refused-no-sandbox) explains the trade-off.

### The run

This guide's run was attended, so it worked on Windows without turning the sandbox off:

```sh
ndx work .
```

![An attended ndx work run, from the task to the run summary](/cli/q-work.png)

Reading the output from the top:

- **Task.** The change it picked, its id and the number of done-when criteria. A change with no
  tasks **runs as one task**.
- **Guard.** How the agent's commands are confined. Without a sandbox, the guard (command allowlist
  and blocked paths) still applies; see [Hench Configuration](./configuration#hench-configuration).
- **Agent Run.** Each tool call the agent makes, as it makes it. The middle of the run is cut here.
- **Proposed Commit.** The commit message the agent wrote, ending in trailers that tie the commit to
  the run and to the change: `N-DX` (vendor, model and run id) and `N-DX-Item` (the change's id).
- **Run Complete.** Status, the commit it landed, duration, turns and token use. The full transcript
  is in the **Run log** under `.run-logs/`, and the run record is in `.ndx/hench/runs/`.

The agent's closing summary may say the work is not finished because the change still needs
placing. Placing and applying are your decisions, not the agent's: the status in the next step is
what counts.

Useful flags:

| Flag | What it does |
|---|---|
| `--task=<id>` | Work on this change or task instead of the next one (full id) |
| `--task=<id> --resolve` | Print every setting the run would use and where each came from, then exit |
| `--iterations=<n>` | Run up to n tasks, one after another |
| `--loop` | Keep picking tasks until nothing is ready |
| `--model=<id>` | Use another model for this run only |

The rest are in the [Commands Reference](./commands#work). In the dashboard, this is
[step 8, Start the agent](./dashboard-walkthrough#_8-start-the-agent-and-watch-it-work).

## 5. Check progress and apply

```sh
ndx status .
```

![ndx status after the run](/cli/q-status.png)

`ndx status` shows the open PRD items (completed ones are hidden; add `--all` to show them), the
completion bar, total token use by tool, and the last work cycle.

The change is **completed**, but it is not yet part of the product's requirements. **Applying** it
writes it into the product map, the layer that records what the product is supposed to do. A
change that was placed on a capability is applied for you when its last task completes (the
default `rex.applyOn: complete`). This one stayed in the Inbox, so apply it yourself, using the id
from step 3, then look at the map:

```sh
rex change apply 98101221-81e5-4da3-a58d-218dfa4d1c4e .
rex product show .
```

![rex change apply, then rex product show](/cli/q-apply.png)

Because the change had no place on the map, applying generated an **area** (`notes`) and a
**capability** under it (`Add deleteNote(index)`). The capability's status is **met**: its change
is done. [What apply does](./concepts/changes-and-apply#what-apply-does) covers the statuses
(*proposed*, *changing*, *met*, *revised*) and what an apply with amendments changes.

Applying writes files under `.ndx/rex/`. Commit them:

```sh
git add .ndx/rex && git commit -m "Apply the deleteNote change"
```

In the dashboard, this is [step 9, Finish](./dashboard-walkthrough#_9-finish-completed-and-applied).

## 6. Analyze the code

```sh
ndx analyze .
```

![ndx analyze](/cli/q-analyze.png)

Analysis runs in phases: an **inventory** of files, the **import** graph, file **classifications**,
**zones** (groups of files that belong together, found by community detection), React
**components** and the **call graph**. Each phase writes a JSON file under `.ndx/sourcevision/`.
It also writes summaries for people and assistants: `CONTEXT.md`, `PRIMER.md`, `llms.txt` and one
`context.md` per zone. The last lines show the model calls it made and their token use.

`.ndx/sourcevision/` is tracked by git, so teammates get the same analysis without rerunning it.
Commit it after each analysis.

Then see what n-dx thinks needs work:

```sh
ndx recommend --actionable-only .
```

![ndx recommend](/cli/q-recommend.png)

Each finding has a severity, the zone it is in, and a short **hash** in brackets that stays the
same between analyses. What to do with a finding:

- **Turn it into a change:** `--accept` takes them all; `--accept=hashes:0b4a5d` takes chosen ones.
- **Dismiss it:** `--acknowledge=0b4a5d --reason=doesnt-apply`. Acknowledged findings are not raised
  again; `--unacknowledge=<hash>` brings one back.

Here the only finding is that `src/notes.js` is used only by tests. That's true of a library with no
app around it yet, so acknowledging it is reasonable. [Self-Heal Loop](./self-heal) covers the
finding lifecycle, and the [Commands Reference](./commands#recommend) covers the options. In the
dashboard, analysis is [step 5](./dashboard-walkthrough#_5-analyze-the-code).

## 7. Open the dashboard

```sh
ndx start .
```

![ndx start](/cli/q-start.png)

`ndx start` registers the project with your **hub**, one small server per user at
`http://127.0.0.1:3117` that serves every project you register at its own address
(`/p/<project>/`). The first `ndx start` starts the hub. The output gives you:

- **URL.** Opening it signs your browser in. The `ndx_nonce` in it works **once**, for **30 minutes**;
  run `ndx start .` again for a fresh one. A used or expired link shows
  [Sign-in needed](./dashboard-failures#sign-in-needed).
- **MCP (rex), MCP (sourcevision).** HTTP endpoints for assistants, and the `claude mcp add`
  commands to register them, with the per-user token they need. You only need these to switch from
  the stdio servers in `.mcp.json`; see [MCP](./mcp).
- **Stop.** `ndx start stop .` stops this project's server.

The dashboard shows the same project: one change, 100% complete, one run.

![The dashboard home for the notes project](/cli/q-dashboard-home.png)

From here, the [Dashboard Walkthrough](./dashboard-walkthrough) shows every step of this guide in
the browser.

## What's next?

- **Open your assistant**: `claude` or `codex`. Your assistant reads its instruction file and
  discovers the skills below automatically.
- **Add your own ideas**: `ndx add "Add SSO support with Google" .`
- **Run several tasks**: `ndx work --auto --iterations=4 .` (on Windows, see
  [step 4](#on-windows-unattended-runs-need-a-sandbox) first)
- **Self-healing loop**: `ndx self-heal 3 .` (analyze → recommend → work, repeated). See
  [Self-Heal Loop](./self-heal).
- **Submit feedback**: `/ndx-feedback "description"` files a GitHub issue with context.
- **When something fails**: [Troubleshooting](./troubleshooting), and
  [Dashboard Failures and Fixes](./dashboard-failures) for the browser.
- **Full command reference**: [Commands](./commands)
- **Day-to-day workflow**: [Workflow](./workflow)

## Skills installed by `ndx init`

`ndx init` writes workflow skills into your assistant's skill directory. They are available as slash commands in your next Claude Code or Codex session:

| Skill | Role in this guide |
|-------|--------------------|
| `/ndx-capture` | Step 3 alternative: adds a freeform idea to the PRD without leaving the chat |
| `/ndx-work` | Step 4: executes PRD tasks with codebase context and workflow discipline |
| `/ndx-status` | Step 5: shows PRD progress and codebase health together |
| `/ndx-feedback` | What's next: files a GitHub issue with your environment details automatically included |

For the full skill inventory and customization guidance, see the [Skills Reference](./skills).
