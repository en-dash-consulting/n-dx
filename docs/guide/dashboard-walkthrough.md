# Dashboard Walkthrough: From a Project to a Finished Ticket

This guide follows one ticket through the n-dx dashboard, from opening a project to the
agent finishing the work and the change being applied. Every screenshot comes from a real
run against a small example repository called `greeter`.

You only need the terminal twice: once to install n-dx, and once to run `ndx start` in your
repository. Everything else happens in the browser.

::: tip What you need
- **Node.js 22 or later** and n-dx installed: `npm install -g @n-dx/core`. See [Getting Started](./getting-started).
- **One LLM vendor you can sign in to.** The default and recommended vendor is Claude Code on
  its own login (`claude login`). For API keys, Codex, Gemini or a local model, see
  [Keys and Tokens](./keys-and-tokens).
- **A git repository**, or let n-dx create one for you. The agent records its work as commits.
:::

**The success flow**, start to finish:

1. [Open your project in the hub](#_1-open-your-project-in-the-hub)
2. [Set the project up](#_2-set-the-project-up)
3. [Trust the configuration](#_3-trust-the-configuration)
4. [Choose the vendor and the model](#_4-choose-the-vendor-and-the-model)
5. [Analyze the code](#_5-analyze-the-code)
6. [Write the ticket](#_6-write-the-ticket)
7. [Commit before you start](#_7-commit-before-you-start)
8. [Start the agent and watch it work](#_8-start-the-agent-and-watch-it-work)
9. [Finish: completed and applied](#_9-finish-completed-and-applied)
**Below the flow:**

- [Other paths](#other-paths): a brand-new project, the setup wizard, placing a change, Work › Up
  next, closing a ticket by hand
- [When something goes wrong](#when-something-goes-wrong): every failure, grouped by topic and
  linked from the step where it happens

---

## 1. Open your project in the hub

The **hub** is one small server per user, at `http://127.0.0.1:3117`. It serves every project you
register, each at its own address, `http://127.0.0.1:3117/p/<project>/`. The hub starts the first
time you run `ndx start`.

In a terminal, go to the repository and run:

```sh
cd ~/code/greeter
ndx start .
```

The command registers the repository and prints its address:

```text
n-dx hub started on http://127.0.0.1:3117 (PID 10576).
n-dx server: project "greeter" registered with the hub.
  Repository: ~/code/greeter (main)
  URL: http://127.0.0.1:3117/p/greeter/?ndx_nonce=…
```

Open the **URL** it prints. That link signs your browser tab in. It works **once**, for
**30 minutes**; to get a fresh one, run `ndx start .` again. If you open the bare address instead,
you get a "Sign-in needed" page.

To see every project you have registered, open **`http://127.0.0.1:3117/hub`**. A repository that
n-dx has never been set up in shows **not initialized** and an **Initialize** button:

![Hub home with the greeter project, not yet initialized](/walkthrough/01-hub-existing-not-initialized.png)

Starting from an empty folder instead? See [A brand-new project](#a-brand-new-project).

**If it goes wrong:** [Sign-in needed](./dashboard-failures#sign-in-needed) ·
[Port already in use](./dashboard-failures#port-already-in-use) ·
[Dashboard shows an old version](./dashboard-failures#dashboard-shows-an-old-version)

---

## 2. Set the project up

A project needs `ndx init` once. That command creates the analysis, PRD and agent folders, the
assistant files (`CLAUDE.md`, `AGENTS.md`, skills, MCP registration) and a first commit.

On an existing repository's card, **Initialize** runs `ndx init` in place with the wizard's
defaults: **Claude** as the vendor and both **Claude Code** and **Codex** assistant surfaces. The
card shows each step as it runs:

![The card while n-dx init runs](/walkthrough/02-hub-init-running.png)

When it finishes, the card shows the project's branch and git state, how much of its plan is done,
and its readiness score. It now offers **Start working** and **Open dashboard**:

![The initialized greeter card](/walkthrough/04-hub-existing-initialized.png)

To pick the vendor and assistants yourself instead of the defaults, use
[the setup wizard](#the-setup-wizard). From a terminal, `ndx init .` does the same; see
[Quickstart step 2](./quickstart#_2-initialize) for what its output means.

**If it goes wrong:** the button turns into **Retry** and shows the error. See
[Initialization failed](./dashboard-failures#initialization-failed).

---

## 3. Trust the configuration

The first time you open a project, a yellow strip across the top says **This repository's
execution config is not trusted**:

![The trust strip on a new project's home page](/walkthrough/05-dashboard-home-untrusted.png)

A repository carries files that decide what the agent may run: the command allowlist, the
test command, the MCP servers. A clone or a pull request can widen them. Until you accept the
configuration on this machine, agent runs use the default guard: **bypassPermissions** is lowered to
**acceptEdits**, and `verify_criteria` does not run the repository's test command. Click **Details**
to see what was found and which files it read:

![Trust details](/walkthrough/06-trust-details.png)

If you wrote this configuration yourself, or you have reviewed it, click **Trust this
configuration**. Your decision is saved in your own n-dx home folder, not in the repository. If
those files change later, the strip comes back and says the configuration **changed since you
trusted it**.

The same review from a terminal is `ndx trust .`, and `ndx trust accept .` accepts it.

With the strip gone, the home page shows the loop n-dx works in. **Analysis** shows what the code
looks like, **Plan** decides what to build, and **Work** has the agent build it:

![The dashboard home page after trusting](/walkthrough/07-dashboard-home-trusted.png)

**If it goes wrong:** [Configuration not trusted](./dashboard-failures#configuration-not-trusted)

---

## 4. Choose the vendor and the model

Open **Settings** with the gear at the bottom left. **Robot Wrangler** is the first page:

![Settings › Robot Wrangler](/walkthrough/08-settings-menu.png)

- The box at the top shows what the **next `ndx work` run** will use: the vendor, how it
  connects, and the model.
- **1 Vendor** shows a card for each vendor, with its state. **Ready · CLI 2.1.347** means the
  CLI was found. **API key missing** and **Not reachable** are explained in
  [Keys and Tokens](./keys-and-tokens).
- **2 Connection** chooses how n-dx reaches the vendor: the vendor's **CLI** (your own login,
  recommended) or its **API** (a key). The API card says which environment variable it needs and
  whether a key was found.

![Vendor and connection cards](/walkthrough/09-robot-wrangler-vendor-connection.png)

- **3 Models** picks a model for each tier. **Agent model** is the one `ndx work` runs. A small
  model is plenty for a small, well-described ticket; this walkthrough uses `claude-haiku-5-5`.

![Choosing the agent model](/walkthrough/10-robot-wrangler-agent-model.png)

Optional: the **Review** section has a **Quick review** switch, experimental and off by default.
With it on, fresh reviewers read each task's changes and one session fixes what they find;
**Reviewers** sets how many, from 1 to 5. It adds cost and time to every task: see
[Quick review](./configuration#quick-review-experimental) before you turn it on.

Click **Save**. The footer reads **All changes saved**, and the top box shows the new model. On
the right, **Credentials valid** confirms the vendor answered. **Re-check** runs the check again
after you fix something.

![Saved, with Credentials valid](/walkthrough/11-robot-wrangler-readiness.png)

Robot Wrangler saves to the project's config file, `.ndx/config.json`. That file is tracked by
git, so the change shows up as an uncommitted file. You commit it in [step 7](#_7-commit-before-you-start).

Using an API key, Codex, Gemini or a local model instead? See [Keys and Tokens](./keys-and-tokens).

**If it goes wrong:** [Credentials failed](./dashboard-failures#credentials-failed) ·
[No API key found](./dashboard-failures#no-api-key-found) ·
[Local server not reachable](./dashboard-failures#local-server-not-reachable)

---

## 5. Analyze the code

**Analysis** (top bar) shows what n-dx learned about the codebase: files, zones (groups of files
that belong together), imports, and **Recommended fixes**.

![The Analysis page](/walkthrough/13-analysis-overview.png)

`ndx init` already ran a quick analysis. Click **Re-analyze** to run the full one. The caret next
to it has more options. Follow the run under **Live**: each phase is listed with its result, along
with the model calls made so far and what they cost:

![A running analysis on the Live page](/walkthrough/15-live-analyze.png)

![The finished analysis](/walkthrough/28-live-analyze-done.png)

Each recommended fix has a **+ PRD** button that turns it into a ticket. This guide writes a
ticket by hand instead.

**From a terminal:** `ndx analyze .`, then `ndx recommend --actionable-only .`; see
[Quickstart step 6](./quickstart#_6-analyze-the-code).

---

## 6. Write the ticket

In n-dx a ticket is a **change**. Every piece of new work enters as a change in the **Inbox**.
**Plan** shows how work moves: Inbox, Proposed, Ready, In progress, Awaiting apply.

Open **Plan** and click **+ Add to the plan**:

![The Plan page and its Add to the plan button](/walkthrough/31-plan-add-button.png)

The **Add to Inbox** tab takes plain text. The first line becomes the title; the whole text
becomes the description. **Batch Import** and **Project Scan** are the other ways in.

Write the ticket the way you would brief a colleague: what to create, where, and how to check it.
A concrete ticket is what lets a small model finish the work in one run:

![Typing the ticket](/walkthrough/33-plan-add-text.png)

Click **Preview the change**. n-dx adds an **In plain terms** summary and a suggested placement:
the capability in your product map that the change belongs to. A new project has no map yet, so
**Leave it in the Inbox** is the right choice.

![The preview of the change](/walkthrough/35-plan-add-preview.png)

Click **Add to Inbox**. Then open the **Inbox** tab and click the change's title to open its
detail panel:

![The change in the Inbox](/walkthrough/37-plan-inbox.png)

![The change's detail panel](/walkthrough/38-change-detail.png)

The detail panel shows the whole ticket: its status, assignee, description, priority, tags, an
estimate of its impact, and the tokens spent on it. Before starting, add at least one **Done when**
criterion. It tells the agent, and the reviewer, when the work is finished. Click **+ criterion**,
type it and confirm:

![Adding a Done when criterion](/walkthrough/40-change-add-criterion.png)

A change with no tasks **runs as one task**. For larger work, use **+ Add Task** to split it into
tasks. Each task then runs on its own.

**From a terminal:** `ndx add change --title="…" --description="…" --criterion="…" .`; see
[Quickstart step 3](./quickstart#_3-write-a-change).

Has this project applied a change before? Then the new change needs a place on the product map
before it can run: see [Place the change](#once-the-project-has-a-product-map-place-the-change).

---

## 7. Commit before you start

Analysis output, your settings and the new change are all files in the repository. The bottom bar
shows how many are uncommitted. **Autonomous runs refuse to start against a dirty tree**, so that
the agent's commits contain only the agent's work.

Click **N uncommitted** in the bottom bar to see the files, then **Stage All & Commit**:

![The uncommitted files panel](/walkthrough/42-uncommitted-panel.png)

Write a message and commit:

![Writing the commit message](/walkthrough/43-commit-dialog.png)

You can also commit from a terminal as usual. **Ignore** next to an untracked file adds it to
`.gitignore`.

**If it goes wrong:** [Run refused: uncommitted files](./dashboard-failures#run-refused-uncommitted-files)

---

## 8. Start the agent and watch it work

In the change's detail panel, click **Start**. It runs this change with its saved run settings;
the caret next to it opens those settings for just this run. You can also start from
[Work › Up next](#starting-from-the-up-next-list).

Those settings include **Quick review (experimental)**: choose **On** or **Off** for this run, or
**Save** to keep the choice on the task.

![The Start button in the detail panel](/walkthrough/41-change-start-button.png)

::: warning Windows: turn off the sandbox for this machine first
A run started from the dashboard is **unattended**, and an unattended run executes the agent's
commands inside an OS sandbox. Windows has no sandbox backend, so the first **Start** on Windows
is refused with "no sandbox backend for win32. Nothing was started." Use **Turn the sandbox
off…** to allow unattended runs on this machine, or run the ticket from a terminal without
`--auto`. See [Run refused: no sandbox](./dashboard-failures#run-refused-no-sandbox).
:::

Once the run starts, the dashboard moves to **Live**. The top bar's **Live** tab shows a count
while anything runs. The run page shows:

- the vendor and model;
- every turn and tool call as it happens;
- the files the agent changed;
- the tests it ran;
- the cost so far.

**Stop** ends the run. The **Work** tab is the feed of what the agent did, and **Log** is the raw
transcript. The main **Live** page lists every running task, the machine's run slots and memory,
and today's spend; its **Stop all** stops every run.

If quick review is on, the run page's **Review** tab shows its stage: reviewing, fixing,
validating the fix or checking it. Afterwards it shows whether the fix was kept or undone, what
became of each finding, and the cost and time. If it says the run stopped and the fix was not undone,
look for the fix in the last commit, the index and the working tree;
[Quick review](./configuration#quick-review-experimental) explains when that happens.

![A run in progress on Live](/walkthrough/49-live-run-in-progress.png)

When the run ends, the same page summarizes it. The summary shows:

- the outcome and wall time (**completed · 1m 4s**);
- the turns, tokens, model and estimated cost;
- what the run did: files changed, tool calls and the commit it landed;
- each **Done when** criterion with a check mark when it is met;
- the completion gates (**Commit gate passed — 1 commit(s)**).

**Re-run** starts it again, and **Capture follow-up** turns something the agent noticed into a new
change. This ticket took 17 turns on `claude-haiku-5-5` and cost about $0.02:

![The finished run on the Live page](/walkthrough/50-live-run-finished.png)

The agent works only inside the guard: the command allowlist and blocked paths from
[step 3](#_3-trust-the-configuration). When the code is done, hench runs the project's test
command (the **validation gate**) and refuses to call the work complete if the tests fail or no code
file changed. It then commits the work, with an `N-DX-Item` trailer naming the ticket.

**If it goes wrong:** [Run refused: no sandbox](./dashboard-failures#run-refused-no-sandbox) ·
[No Start button](./dashboard-failures#no-start-button-the-change-is-not-placed) ·
[The run failed](./dashboard-failures#the-run-failed) ·
[Save refused while the agent runs](./dashboard-failures#save-refused-while-the-agent-runs)

**From a terminal:** `ndx work .` (attended) or `ndx work --auto .`; see
[Quickstart step 4](./quickstart#_4-let-the-agent-build-it).

---

## 9. Finish: completed and applied

When the run ends **completed**:

- the change's status reads **Completed**;
- **Hench Runs** (the **runs** indicator in the bottom bar) lists the run with its outcome, turns,
  tokens, model and the files it changed;
- **Work › Statistics** counts it in today's task completion.

![Hench Runs: the run completed](/walkthrough/51-hench-runs-completed.png)

The agent's commit carries trailers that tie the code to the ticket:

```text
feat(greeter): add farewell() greeting

N-DX: claude/claude-haiku-5-5 · run 4f0d513a-…
N-DX-Item: 538fca75-0166-404e-80b7-db1089df244e
N-DX-Status: 538fca75-… in_progress → completed
```

**Apply** is the last step: it writes the finished change into the product map. A change that
was placed on a capability is applied for you when its last task completes; that is the default
setting, `rex.applyOn: complete`. This change stayed in the Inbox and was never placed, so **Plan**
shows it under **Awaiting apply**, *Waiting for a steward to apply it*. Open it and click
**Apply…**:

![The completed change, with Apply…](/walkthrough/53-change-completed-apply.png)

The preview lists what applying writes. An unplaced change gets a product area and a capability
generated for it. Click **Apply**:

![The apply preview](/walkthrough/54-apply-preview.png)

Applying moves the change out of the Inbox and writes the product map under `.ndx/rex/product/`.
Commit those files as in [step 7](#_7-commit-before-you-start). Because PRD files changed, the
trust strip may come back too; review it and trust it again
([why](./dashboard-failures#configuration-not-trusted)). **Plan** now shows every stage empty
and the new **greeter** product area:

![Plan after the change is applied](/walkthrough/56-plan-done.png)

The ticket is done: its code is committed, its tests pass, and the product map records it.

**From a terminal:** `ndx status .`, then `rex change apply <id> .`; see
[Quickstart step 5](./quickstart#_5-check-progress-and-apply).

---

## Other paths

The flow above is the shortest way through. These are the common alternatives to one of its steps.

### A brand-new project

Instead of [step 1](#_1-open-your-project-in-the-hub), you can start a project that doesn't exist
yet from the hub home page. Click **New project**:

![The New project button on the hub home](/walkthrough/16-hub-new-project-button.png)

Two fields appear. **Folder it goes in** is filled in with the folder where most of your
registered projects already live. **Project folder name** is the new folder's name:

![The New project panel](/walkthrough/17-hub-new-project-panel.png)

As you type, the panel shows the exact absolute path it is about to create, so you never create a
folder somewhere you didn't expect:

![The panel previews the full path: Will create D:\workspace\ndx-demo\todo-app](/walkthrough/18-hub-new-project-preview.png)

Click **Create and set up**. n-dx creates the folder, registers it with the hub and opens its
[setup wizard](#the-setup-wizard).

**If it goes wrong:** [New project refused](./dashboard-failures#new-project-refused)

### The setup wizard

Opening a project that is not set up yet, or creating one with **New project**, shows the n-dx
landing page with a setup wizard. It replaces [step 2](#_2-set-the-project-up) when you want to
choose the vendor and assistants yourself. Afterwards, carry on from
[step 3](#_3-trust-the-configuration).

![The setup wizard with Claude selected](/walkthrough/20-wizard-claude.png)

1. **Which assistant(s) will you use?** Tick **Claude Code**, **Codex** or both. n-dx writes
   instruction files, skills and MCP registration for each one you tick.
2. **Which LLM will power autonomous execution?** Pick the vendor the agent runs on:

   | Tab | What it needs | Notes |
   |---|---|---|
   | **Claude** (Anthropic) | The `claude` CLI, installed and signed in | Recommended default |
   | **Codex** (OpenAI) | The `codex` CLI, installed and signed in | |
   | **Google** (Gemini) | A Gemini API key | The key field is optional here; you can [add it later](./keys-and-tokens#google-gemini) |
   | **Local** (LM Studio / Ollama) | A running local server | Host and port fields; defaults `localhost:1234` |

   ![Google selected: the optional Gemini API key field](/walkthrough/21-wizard-google-key.png)

   ![Local selected: host and port fields](/walkthrough/22-wizard-local.png)

3. **This folder is not a git repository.** This question appears only when the folder has no
   repository. Leave **Create a git repository here** ticked: auto-commit, pair programming and the
   agent's run loop all need one.

   ![The git question for a new folder](/walkthrough/24-wizard-git.png)

4. Click **Initialize project**. On a large codebase this can take a minute:

   ![Setting up](/walkthrough/25-wizard-progress.png)

When it reports **Ready — opening your dashboard…**, the page switches to the dashboard for
the project:

![The dashboard of a freshly initialized project](/walkthrough/27-new-project-dashboard.png)

**Prefer the terminal?** under the wizard shows the same steps as commands.

### Once the project has a product map: place the change

The first change you apply ([step 9](#_9-finish-completed-and-applied)) creates the project's
**product map**. From then on, **an Inbox change does not run until it is placed on that map**:
the detail panel says *n-dx work skips its tasks until it has a place on the product map*, it has
no **Start** button, and **Work › Up next** reports *Nothing actionable in the PRD*.

Placing it takes one step in the detail panel. Under **Where it goes**, pick the capability the
change belongs to, or search for one. Choose the relation: **Touches** when the change only
affects that capability, or **Amends** when it changes what the capability promises. The panel
previews the capability before and after. Click **Place**; **Start** appears. If nothing fits,
**Nothing fits** keeps it in the Inbox for a steward to sort out.

![Placing a change on the product map](/walkthrough/46-place-change.png)

### Starting from the Up next list

**Work › Now › Up next** lists what the agent would pick next. Click **Start work** to run it, or
use **Add to queue** to line up several tickets:

![Work › Now](/walkthrough/45-work-page.png)

### Closing a ticket by hand

Not every ticket needs the agent: some are done by a person, or turn out to be done already. Open
the change's detail panel and click the **Completed** status:

![The status buttons in the detail panel](/walkthrough/M01-status-buttons.png)

A completed change waits in **Awaiting apply**. Click **Apply…** in its detail panel. The preview
lists what applying writes to the product map. A change that was never placed gets an area and a
capability generated for it. Click **Apply** to finish:

![Apply… on a completed change](/walkthrough/M03-apply-button.png)

![The apply preview](/walkthrough/M04-apply-preview.png)

The other statuses mean the following:

- **In Progress**: someone is on it.
- **Failing**: the last attempt broke something.
- **Blocked**: it is waiting on something else.
- **Deferred**: not now.
- **Cancelled**: it won't be done.
- **Deleted**: it was a mistake.

---

## When something goes wrong

Every failure has its own section in **[Dashboard Failures and Fixes](./dashboard-failures)**, with
what you see, why, and what to do. They are grouped by topic, in the order of the steps above.

### Opening the dashboard (step 1)

| You see | Go to |
|---|---|
| "Sign-in needed" / "This sign-in link has expired or was already used" | [Sign-in needed](./dashboard-failures#sign-in-needed) |
| The port is taken | [Port already in use](./dashboard-failures#port-already-in-use) |
| The dashboard looks stale after an upgrade | [Dashboard shows an old version](./dashboard-failures#dashboard-shows-an-old-version) |

### Creating and setting up a project (step 2)

| You see | Go to |
|---|---|
| New project: "That folder already exists" or "The name is one folder, not a path" | [New project refused](./dashboard-failures#new-project-refused) |
| The hub card shows **Retry**, or the wizard shows an error | [Initialization failed](./dashboard-failures#initialization-failed) |

### Trust (step 3)

| You see | Go to |
|---|---|
| Yellow strip: config **not trusted** or **changed since you trusted it** | [Configuration not trusted](./dashboard-failures#configuration-not-trusted) |

### Vendor, model and keys (step 4)

| You see | Go to |
|---|---|
| **Credentials failed** in Robot Wrangler | [Credentials failed](./dashboard-failures#credentials-failed) |
| **API key missing**, or **Needs ANTHROPIC_API_KEY · none found** | [No API key found](./dashboard-failures#no-api-key-found) |
| **Not reachable · localhost:1234** | [Local server not reachable](./dashboard-failures#local-server-not-reachable) |

Setting up keys and tokens for each vendor, and for MCP connections, is covered step by step in
**[Keys and Tokens](./keys-and-tokens)**.

### Starting a run (steps 7 and 8)

| You see | Go to |
|---|---|
| No **Start** button; **Up next** says "Nothing actionable in the PRD" | [No Start button: the change is not placed](./dashboard-failures#no-start-button-the-change-is-not-placed) |
| "Autonomous runs refuse to start against a dirty tree" | [Run refused: uncommitted files](./dashboard-failures#run-refused-uncommitted-files) |
| "no sandbox backend for win32. Nothing was started." | [Run refused: no sandbox](./dashboard-failures#run-refused-no-sandbox) |

### During and after a run (steps 8 and 9)

| You see | Go to |
|---|---|
| The run ends **failed**, or the ticket shows **Failing** | [The run failed](./dashboard-failures#the-run-failed) |
| A save answers **409**, or settings won't save during a run | [Save refused while the agent runs](./dashboard-failures#save-refused-while-the-agent-runs) |

## Skills used in this guide

Each step in this guide also has an assistant skill, for when you'd rather do it from Claude Code or Codex than from the dashboard.

| Skill | Source | Role in this guide |
|-------|--------|--------------------|
| `/ndx-config` | [`.agents/skills/ndx-config/SKILL.md`](./skills#ndx-config) | Step 4: sets the vendor, model and CLI path, like Robot Wrangler |
| `/ndx-capture` | [`.agents/skills/ndx-capture/SKILL.md`](./skills#ndx-capture) | Step 6: turns a request from the conversation into a change in the Inbox |
| `/ndx-work` | [`.agents/skills/ndx-work/SKILL.md`](./skills#ndx-work) | Step 8: picks the next task and works on it in your assistant session |
| `/ndx-status` | [`.agents/skills/ndx-status/SKILL.md`](./skills#ndx-status) | Step 9: shows PRD progress, like the Plan page |

For the full skill inventory and customization guidance, see the [Skills Reference](./skills).

See also: [Quickstart](./quickstart) (the same loop from the terminal), [Workflow](./workflow),
[Troubleshooting](./troubleshooting), [Changes and Apply](./concepts/changes-and-apply).
