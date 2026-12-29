# Existing project onboarding

![En-d-Rex](../../documentation/n-d-rex.png)

You have a real codebase with real history. This guide adds n-dx without touching your code. It
takes a read-only analysis baseline, lets you triage what that analysis found, commits a clean
baseline, and only *then* plans work: a small set of changes scoped to what matters, not every
finding bulk-imported into a noisy backlog.

Every screenshot on this page comes from a real run of n-dx 1.0.1 against a small example
repository, `inventory`. It has six commits of history, a circular import between two modules and
an old CSV importer nobody calls any more. The model was `claude-haiku-5-5`.

::: tip Starting from scratch?
If your project is brand new or empty, use the [Quickstart](./quickstart) instead. It's the same
flow without the cleanup pass.
:::

## Prerequisites

- **Node.js 22 or later**, and **git**.
- **A clean working tree.** Commit or stash in-progress work first: `ndx init` writes new files at
  the repository root and in a few dot-folders, and you want to review them on their own.
- **One LLM vendor you can sign in to.** The default is the Claude Code CLI on its own login
  (`claude login`). Other vendors and API keys: [Keys and Tokens](./keys-and-tokens).

## 1. Install

```sh
npm install -g @n-dx/core
```

pnpm (`pnpm add -g @n-dx/core`) works the same way. Other install paths are in
[Getting Started](./getting-started#installation).

## 2. Initialize, but review before you commit

By default `ndx init` commits the files it writes. On a repository others work in, look at them
first: `--no-commit` leaves them in your working tree.

```sh
ndx init --no-commit .
```

Without flags, init asks which LLM provider and model to use. This run answered both with flags:

![ndx init --no-commit](/cli/e-init.png)

The summary is the same as on a new project. The [Quickstart](./quickstart#_2-initialize) walks
through each line. The last line differs: **Init files left uncommitted (--no-commit). Commit them
before `ndx work`.** Here is what init added:

![git status after ndx init --no-commit](/cli/e-gitstatus.png)

| Path | What it is | Commit it? |
|---|---|---|
| `.ndx/` | n-dx's state: `config.json` (vendor, model, settings), `rex/` (the PRD), `hench/` (agent configuration), `sourcevision/` (analysis) | Yes; the runtime parts inside are already ignored |
| `.gitignore` (modified) | n-dx's runtime paths, appended to yours | Yes |
| `.gitattributes` | Pins LF line endings on files n-dx writes, and names the merge drivers for PRD files | Yes |
| `CLAUDE.md`, `.claude/` | Claude Code instructions, skills and permissions | Yes, except `.claude/settings.local.json`, which stays personal |
| `AGENTS.md`, `.agents/`, `.codex/` | Codex instructions, skills and MCP configuration | Yes |
| `.mcp.json` | Registers the rex and sourcevision MCP servers for every checkout | Yes |

If the repository already had a `CLAUDE.md` or `AGENTS.md`, `git diff` on it shows exactly what
init changed.

## 3. Pre-flight analysis (read-only)

Get an architectural baseline before n-dx plans anything:

```sh
ndx analyze .
```

![ndx analyze on the inventory repository](/cli/e-analyze.png)

Analysis writes only under `.ndx/sourcevision/`: the file inventory, import graph, zones and
findings, plus summaries for people and assistants (`CONTEXT.md`, `PRIMER.md`, `llms.txt`). Here it
found the cycle between `src/report.js` and `src/store.js`, and the export nothing imports in
`src/legacy-import.js`. The [Quickstart](./quickstart#_6-analyze-the-code) explains the phases.

Then read what it recommends:

```sh
ndx recommend --actionable-only .
```

![ndx recommend on the inventory repository](/cli/e-recommend.png)

`--actionable-only` keeps anti-patterns, suggestions and move-file findings, the kinds you can fix
in code, and drops pure observations. Each
finding has a short **hash** in brackets, such as `0bfc4c`. The hash survives re-analysis, so use it
when you accept or dismiss a finding.

The dashboard shows the same analysis with more room: the zone map, the import cycle, the
readiness gaps and every recommended fix with a **+ PRD** button. Run `ndx start .` (see
[step 9](#_9-start-the-dashboard-and-hand-off-to-the-team)) and open **Analysis**:

![The Analysis page for the inventory repository](/cli/e-dashboard-analysis.png)

Skim `.ndx/sourcevision/CONTEXT.md` for the summary. The goal here is a mental model; you don't need
to act on anything yet. [Codebase Onboarding](./onboarding) goes further, exploring zones with the
MCP tools and the `/ndx-zone` skill.

## 4. Check the `.gitignore` and commit the baseline

Init already added n-dx's runtime paths to your `.gitignore`. Review what it appended:

![The lines ndx init added to .gitignore](/cli/e-gitignore.png)

The ignored paths are things that change on every run and mean nothing to anyone else: agent run
records and locks (`.ndx/hench/runs/`, `.ndx/hench/locks/`), caches, the execution log, the
dashboard's PID and port files, `.run-logs/`, and `.ndx/config.local.json`, the file for
machine-local settings such as a sandbox override. [.gitignore for ndx projects](./gitignore)
explains the reasoning for each kind of path.

What stays tracked is what your team should share: the configuration, the PRD, and the analysis in
`.ndx/sourcevision/`. A committed analysis means teammates do not have to rerun it. Commit the
baseline:

```sh
git status --short    # check the list once more
git add -A
git commit -m "chore: add n-dx (init and analysis baseline)"
```

## 5. Triage findings

Before n-dx turns findings into work, **acknowledge** the ones you do not intend to fix:
intentional design choices, work someone else owns, or anything out of scope. An acknowledged
finding is not raised again, and it never becomes a task.

In this repository, analysis flagged the zone name `src-2` as ambiguous. That is a naming opinion,
not a code problem, so acknowledge it by its hash:

```sh
ndx recommend --acknowledge=107f55 --reason="the zone name is fine as it is" .
```

![Acknowledging one finding](/cli/e-ack.png)

- **`--reason`** is free text, but the canonical reasons sort better in reports: `tool-artifact`,
  `already-done`, `doesnt-apply`, `over-engineered`, `speculative`.
- **Several at once:** `--acknowledge=107f55,0bfc4c`.
- **Undo:** `--unacknowledge=107f55`. **See them again:** `--show-all`.

Acknowledgements are kept in `.ndx/rex/acknowledged-findings.json`. Init does not ignore that file.
Commit it to share your triage with the team, or add it to `.gitignore` to keep it personal.
[Self-Heal Loop](./self-heal#fuzzy-acknowledgment) explains how an acknowledgement still matches
when a later analysis words the same finding differently.

## 6. Pre-emptive self-heal (optional, recommended for older repos)

**Self-heal** turns the mechanical findings, such as unused exports and simple anti-patterns, into
changes and lets the agent fix them, so your plan doesn't fill up with clean-up work. Start with
`--capture-only`: it runs analysis, picks the actionable findings and files them as changes, and
stops before the agent runs:

```sh
ndx self-heal 1 --capture-only .
```

![ndx self-heal --capture-only](/cli/e-selfheal.png)

- The finding acknowledged in step 5 was skipped ("1 finding acknowledged").
- **Structural** findings, which are opinions about zone boundaries such as the import cycle here,
  are left out unless you pass `--include-structural`.
- The one finding left became a change in the Inbox, tagged `self-heal`.

List what it filed, with each change's id:

```sh
rex change inbox .
```

![rex change inbox](/cli/e-inbox.png)

Commit the new changes, then let the agent work through them, one at a time with `--task=<id>` or
all together:

```sh
git add -A && git commit -m "Capture self-heal fixes"
ndx work --task=f6aaf0d8-ad74-47f3-8f36-1bedf64268af .     # one change, attended
ndx work --auto --loop .                                   # every ready change, unattended
```

On Windows, unattended runs need the sandbox turned off first; see
[the Quickstart](./quickstart#on-windows-unattended-runs-need-a-sandbox).

::: warning The full loop stops at step 4 today
`ndx self-heal 1 --yes .` is meant to run all five steps: analyze, recommend, accept, let the agent
fix, acknowledge. On a freshly initialized project it stops at step 4, "Refusing to start an
autonomous run with N uncommitted file(s)", because its own step-1 analysis rewrote the tracked
files in `.ndx/sourcevision/`. Until that is fixed, use `--capture-only`, commit, and run
`ndx work` as above.
:::

**When to skip this step:** the repository is small or the findings are few, or you want to review
every code change by hand before it lands. **When to go further:** the codebase is genuinely messy
or prototype-quality; see [Cleaning Up a Vibe-Coded App](./vibe-cleanup).

## 7. Plan the work: review, don't blanket-accept

```sh
ndx plan .
```

`ndx plan` runs a fresh analysis, then scans the code, tests and documents for proposals: features
and tasks the project seems to need. In a terminal it shows them for review, a page at a time.
Accept what fits your roadmap and reject the rest. Proposals you don't get to are kept in
`.ndx/rex/pending-proposals.json`, and `rex analyze --accept` takes them later.

**Do not pass `--accept` here.** The blank-project flow can accept everything because there is no
existing context to filter against. On a repository with history it is a recipe for a noisy
backlog.

::: warning Read every proposal
The scan reads every document in the repository, including the skill files `ndx init` just wrote
into `.claude/skills/` and `.agents/skills/`. In the run for this guide, it proposed epics about
n-dx's own workflow ("Adversarial review workflow", "n-dx workflow skills") alongside the real
clean-up work. Reject anything that describes n-dx rather than your product.
:::

Accepted items land in the PRD under `.ndx/rex/`: requirements in `product/`, work in `changes/`.
See [PRD Storage Layout](./prd-storage). The `/ndx-plan` skill runs the same review inside your
assistant.

## 8. Validate and commit the PRD baseline

Check the PRD's structure, then look at the plan as a whole:

```sh
rex validate .
ndx status .
```

![rex validate](/cli/e-validate.png)

`rex validate` checks the config and PRD schemas, the dependency graph (no cycles in `blockedBy`),
unique names among open items, stuck tasks and release plans. It prints **All checks passed**, or
names each problem; `rex fix` repairs the common ones.

![ndx status](/cli/e-status.png)

`ndx status` lists the open items with their priority, the completion bar and the token use so
far. Its last line suggests what to do next.

::: info What about `ndx ci`?
`ndx ci .` runs these checks and more in one pipeline: analysis, zone health, gateway imports, a
scan for API keys in config, PRD validation. It also runs two checks written for the n-dx
repository itself, a required `CODE_OF_CONDUCT.md` and `pnpm docs:build`, so on most projects it
reports **CI pipeline failed** on those two alone. Read the per-phase lines: the ones that matter
for your PRD are **rex validate** and **structure health**.
:::

When the checks pass, commit:

```sh
git add .ndx && git commit -m "chore: integrate n-dx (initial PRD)"
```

## 9. Start the dashboard and hand off to the team

```sh
ndx start .
```

![ndx start for the inventory repository](/cli/e-start.png)

The project now has its own address on your hub, `http://127.0.0.1:3117/p/inventory/`. Open the
URL it prints; the sign-in link works once, for 30 minutes. The
[Quickstart](./quickstart#_7-open-the-dashboard) explains each line, and the
[Dashboard Walkthrough](./dashboard-walkthrough) covers the dashboard itself.

For teammates: after they pull, they need only `npm install -g @n-dx/core` and `ndx start .`. The
committed analysis, PRD and configuration give them the same baseline you just built, so there is
no re-analysis and no re-init. If the repository's execution settings (command allowlist, test
command, MCP servers) differ from n-dx's defaults, each of them is asked to
[trust that configuration](./dashboard-walkthrough#_3-trust-the-configuration) on their own
machine before agent runs use it.

## What's next?

- **Build a mental model of the codebase**: [Codebase Onboarding](./onboarding), which uses the MCP tools and the dashboard to explore zones interactively
- **Heavier cleanup pass**: [Cleaning Up a Vibe-Coded App](./vibe-cleanup), for when the repo needs more than one self-heal iteration
- **Keep the PRD aligned over time**: [Change Management](./change-management), covering drift detection, post-sprint pruning and archive management
- **The self-heal loop in depth**: [Self-Heal Loop](./self-heal), covering the finding lifecycle, fuzzy acknowledgment and regression guards
- **When something fails**: [Troubleshooting](./troubleshooting) and [Dashboard Failures and Fixes](./dashboard-failures)
- **All commands and flags**: [Commands](./commands)
- **Day-to-day workflow**: [Workflow](./workflow)

## Skills used in this guide

Each skill below maps to a step in this guide. Edit the linked file in your project to customize that step's behavior in your assistant session.

| Skill | Source | Role in this guide |
|-------|--------|--------------------|
| `/ndx-zone` | [`.agents/skills/ndx-zone/SKILL.md`](./skills#ndx-zone) | Step 3: explores zone health metrics from the pre-flight analysis to identify highest-risk areas |
| `/ndx-plan` | [`.agents/skills/ndx-plan/SKILL.md`](./skills#ndx-plan) | Step 7: generates the initial PRD interactively, filtered by the findings you triaged in Step 5 |
| `/ndx-status` | [`.agents/skills/ndx-status/SKILL.md`](./skills#ndx-status) | Step 8: confirms PRD integrity after acceptance and before the first commit |
| `/ndx-config` | [`.agents/skills/ndx-config/SKILL.md`](./skills#ndx-config) | LLM setup: sets vendor, API key, model, and CLI path during init |
| `/ndx-work` | [`.agents/skills/ndx-work/SKILL.md`](./skills#ndx-work) | Step 6 and after: executes the captured fixes and the first tasks from the accepted PRD |

Related guides: [Codebase Onboarding](./onboarding) (interactive zone exploration after the baseline is committed), [Cleaning Up a Vibe-Coded App](./vibe-cleanup) (heavier remediation when pre-flight findings are extensive), [Change Management](./change-management) (keeping the PRD aligned over time), [n-dx vs Spec Kit](./n-dx-vs-spec-kit) (how n-dx differs from Spec Kit, OpenSpec, and Kiro).

For the full skill inventory and customization guidance, see the [Skills Reference](./skills).
