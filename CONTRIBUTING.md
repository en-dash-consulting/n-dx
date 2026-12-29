# Contributing to n-dx

Thank you for contributing. This guide covers the extra tooling and steps a
contributor needs beyond what a regular user installs.

---

## Prerequisites

- **Node.js ≥ 22** (22 LTS) — use the version in `.nvmrc` (`nvm use` / `fnm use`); CI also tests Node 26
- **pnpm ≥ 10** — `npm install -g pnpm@10` (pnpm then switches to the version locked in `package.json`)

See [Platform-specific notes](#platform-specific-notes) for Windows/macOS/Linux setup details.

---

## End-user prerequisites vs contributor prerequisites

| Requirement | User | Contributor |
|-------------|:----:|:-----------:|
| Node.js ≥ 22 (22 LTS) | ✅ | ✅ |
| pnpm ≥ 10 | ✅ | ✅ |
| An LLM API key (Anthropic or OpenAI) | ✅ | optional |
| Git | – | ✅ |
| pnpm workspace bootstrap (`pnpm install`) | – | ✅ |
| TypeScript compiler (installed via pnpm) | – | ✅ |
| Xcode Command Line Tools (macOS) | – | see below |

---

## Setup Steps

A one-shot sequence from fresh clone to passing `pnpm build`:

```sh
git clone https://github.com/en-dash-consulting/n-dx.git
cd n-dx
npm install -g pnpm@10   # pnpm then runs the exact version locked in package.json
pnpm install             # bootstrap all workspace dependencies
pnpm build               # compile all packages (TypeScript → dist/)
```

That's it — the build output is in each package's `dist/` directory. Run `pnpm test` to confirm everything passes.

---

## What to Focus On

New contributors get the most traction by targeting areas with clear scope and
quick feedback. Here are three high-leverage starting points:

### 1. Open self-heal items

`ndx self-heal` analyses the codebase and creates tagged PRD tasks from its
findings. Run it with `--capture-only` to populate the backlog without
triggering autonomous execution:

```sh
ndx self-heal --capture-only .
ndx status .          # inspect the tagged items
```

Filter to self-heal tasks specifically:

```sh
rex status --tag self-heal
```

These tasks are small, well-scoped, and come with built-in acceptance
criteria — good for a first contribution.

### 2. PRD items tagged `help-wanted`

Items carrying a `help-wanted` tag are ones the core team has identified as
good contributor targets — they are scoped, described, and unblocked:

```sh
rex status --tag help-wanted
ndx start .           # browse and filter in the dashboard
```

### 3. Documentation gaps

Recent audits have catalogued missing or out-of-date docs:

- `docs/doc-delta-audit.md` — gap inventory from the last audit cycle
- `docs/cli-ui-gap.md` — CLI/UI discrepancies
- `docs/config-schema-ui-gap.md` — config schema coverage gaps

If you find a gap not on the list, add it to the PRD with `ndx add "description"
--tag documentation` so it is tracked.

---

## Development setup

### 1. Node.js

Use the version pinned in `.nvmrc` (**Node 22**). This satisfies the
`engines.node: ">=22.0.0"` requirement. CI runs every job on Node 22 and also
runs the test suites on Node 26 (Linux).

```sh
# nvm
nvm install          # reads .nvmrc automatically
nvm use

# fnm
fnm use              # also reads .nvmrc
```

Node 22 is the floor declared in every `package.json` `engines` field.

### 2. pnpm

```sh
npm install -g pnpm@10
```

This works on Node 22 and on Node 26. `package.json` sets
`"packageManager": "pnpm@10.33.0"`, and pnpm 10 reads it and switches to that
exact version on first use (`manage-package-manager-versions`, on by default).

Corepack is optional. Node 22 bundles it (`corepack enable && corepack install`
also works there); Node 25 and later do not, so `corepack enable` fails with
"command not found" unless you first run `npm install -g corepack`.

### 3. Clone and bootstrap

```sh
git clone https://github.com/en-dash-consulting/n-dx.git
cd n-dx
pnpm install        # install all workspace dependencies
pnpm build          # compile all packages (TypeScript → dist/)
```

`pnpm install` at the monorepo root installs every package in `packages/`
through the pnpm workspace. Never run `npm install` here.

### 4. Link the CLI globally (optional)

```sh
cd packages/core
pnpm link --global
```

Link from `packages/core`, not the monorepo root — the published package name
is `@n-dx/core` and the global entry point lives there.

### 5. Common tasks

```sh
pnpm build          # build all packages
pnpm typecheck      # TypeScript type-check all packages
pnpm test           # run full test suite
pnpm preflight      # mirrors CI: build → typecheck → docs → test
```

`pnpm test` runs both the root-level Vitest suite and each package's own test
script. See [TESTING.md](TESTING.md) for test-tier conventions (unit /
integration / e2e).

### 6. Testing changes against a real project (dev-link)

`pnpm link` (step 4) registers the build globally once. To iterate on code changes and test
them inside another project use the **dev-link** skill, which manages the link/unlink cycle:

```sh
# Inside the n-dx monorepo — after editing code:
pnpm build --filter @n-dx/core    # rebuild only the CLI package

# In Claude Code (from inside the n-dx repo):
/dev-link local    # link packages/core globally so `ndx` uses your dev build
```

Then switch to your target project and run `ndx` commands normally. The global `ndx` binary
resolves from your local build.

```sh
/dev-link npm      # when done — restore the published npm version
```

Run `/dev-link` with no argument to check which version is currently active.

---

## How To Contribute

### Branch → commit → PR

1. **Create a topic branch** from `main`:

   ```sh
   git checkout -b feat/your-feature-name
   ```

2. **Make focused changes.** One logical change per commit.

3. **Run the pre-commit gates** — both must pass before you push:

   ```sh
   pnpm typecheck      # TypeScript type-check all packages
   pnpm test           # full test suite
   ```

   Or run both at once with the preflight alias:

   ```sh
   pnpm preflight      # build → typecheck → docs → test (mirrors CI)
   ```

4. **Stage and commit:**

   ```sh
   git add <files>
   git commit -m "feat(package): short description of what and why"
   ```

5. **Run the health gate** before pushing:

   ```sh
   ndx ci .
   ```

   This runs `sourcevision analyze`, validates PRD health, and checks zone
   coupling/cohesion metrics. Fix any gate failures before opening the PR —
   the same gate runs in CI.

6. **Open a pull request** targeting `main`.

---

### Commit trailers

`ndx work` (the autonomous agent loop) appends machine-readable
[git trailers](https://git-scm.com/docs/git-interpret-trailers) to every
commit it creates. Human contributors do not need to write these manually,
but knowing what they mean helps you navigate the project history:

| Trailer | Meaning |
|---------|---------|
| `N-DX-Status: <id> <from> → <to>` | PRD item status transition captured in this commit (e.g. `in_progress → completed`). The dashboard uses this to correlate commits with PRD items. |
| `N-DX: <vendor>/<model> · run <run-id>` | LLM vendor, model name, and hench run ID that authored the commit. |
| `N-DX-Item: <item-id>` | The PRD item this commit is for. Older commits carry a dashboard permalink instead; readers accept both forms. |

If you are closing a PRD task with a manual commit, add an `N-DX-Status`
trailer so the dashboard picks up the transition, and an `N-DX-Item` trailer
naming the item the commit realizes:

```
feat(rex): fix duplicate detection edge case

N-DX-Status: <item-id> in_progress → completed
N-DX-Item: <item-id>
```

**The one-item rule.** Emit `N-DX-Item` when the commit is for exactly one PRD
item, using the bare id — never a dashboard URL, which bakes your host into
permanent history. Omit it when the commit spans several items or none (a
dependency bump, a docs fix): naming one of several would attribute the whole
commit to it. `rex`'s realized-by edge reads this trailer and no other part of
the message, so a commit without it is invisible to the evidence layer even
when the subject names the item.

Keep the trailers in one unbroken run of lines at the end of the message. Git
stops parsing at the first blank line, so a trailer below one is body text.

The same applies to pull requests: `.github/pull_request_template.md` ends in a
trailer block. The repository lands with merge commits only, and the merge
commit's body is the PR description, so the template's trailer block still
reaches `main`.

---

### Landing a pull request

`main` has a merge queue. To land a PR:

1. **Get the approval.** Where `.github/CODEOWNERS` covers a path you changed,
   that includes a code-owner approval.
2. **Click "Merge when ready".** The queue tests `main` plus your PR (or a
   batch of queued PRs) on a temporary `gh-readonly-queue/main/*` branch and,
   if the required checks pass, lands it with a merge commit.

Rules:

- **The queue's merge method is merge commit. Never squash or rebase.** rex
  reads when a change landed from git ancestry and `N-DX-Item` trailers;
  squashing or rebasing rewrites both. Squash and rebase are disabled for the
  repository, and the queue setting must stay on merge commit.
- **A stack lands by queueing its top PR only.** The top PR targets `main` and
  carries every lower layer. Never queue a lower layer on its own.
- **Merge `main` into your branch only when it conflicts.** The queue does the
  up-to-date testing, so routine "Update branch", rebuilds and gate re-runs
  before landing are no longer needed.

---

### Running CI on a pull request

Pull requests, draft or ready, do not run CI when you push, to save Actions
minutes. To run it:

- **Add the `ci:run` label.** CI runs on the PR's merge commit and the label is
  removed when the run starts; add it again for the next commit. (On a fork PR
  the removal can fail; a maintainer removes it by hand.)
- **Or use Run workflow** on the CI workflow in the Actions tab. It runs the
  branch head, not merged with its base.

A PR cannot merge until the required checks have run on its latest commit,
including after you update it from `main`. CodeQL and Dependency Review still
run automatically on ready PRs. Only people with write access can add labels,
so outside contributors ask a maintainer.

**Jobs GitHub found no runner for are re-run automatically.** GitHub cancels a
job it cannot get a runner for ("The job was not acquired by Runner of type
hosted"). When a CI run, a pull-request run of Standalone executables or a
run of the macOS full suite (`macos-full.yml`, started by hand) fails only
because of such jobs, the Runner retry workflow waits 10 minutes, checks again
and re-runs the failed jobs, up to run attempt 7 (manual re-runs count). It
never re-runs a run that also has a real failure, a time-limit kill or a job
cancelled by a person or a newer run, nor one whose PR is closed, whose branch
has moved or is gone, or that a newer run of the same workflow replaced.
A failed `CI Gate` does not stop a retry, because it only repeats other jobs'
results.
When it reaches attempt 7 it gives up and its own run fails. Only for a
pull-request run does it also post (or update) one PR comment naming the lost
jobs; for any other run, such as the macOS full suite, the failed Runner retry
run is the notice. Either means GitHub had no runner, not that a test failed;
re-run with `gh run rerun <id> --failed`. To see what
it would do for a run without changing anything, start Runner retry from the
Actions tab with that run's id and `dry-run` left on, or
`gh workflow run runner-retry.yml -f run-id=<id>`. The decisions are in
`scripts/lib/runner-retry.mjs`.

---

### Linking code to PRD items

When hench runs a task it stages `.rex/prd_tree/` changes alongside the code
in the same commit, so each commit carries both the code delta and the PRD
status transition atomically. For human contributions to a tracked task,
follow the same pattern: stage `.rex/prd_tree/` with your code and include
the `N-DX-Status` trailer. The `ndx status` output and the dashboard both
reflect the change immediately.

---

## Platform-specific notes

### macOS

Some indirect dependencies use native Node add-ons (bindings compiled with
`node-gyp`). If a `pnpm install` fails with a compilation error:

```sh
xcode-select --install
```

This installs the Xcode Command Line Tools (compilers, make, Python). You do
**not** need the full Xcode IDE.

### Linux

No extra steps. CI runs on `ubuntu-latest`; any modern Debian/Ubuntu or
Fedora/RHEL environment works.

### Windows

**WSL2 is the recommended path.** Set up WSL2 with Ubuntu, then follow the
Linux instructions inside the WSL shell.

```powershell
# PowerShell — enable WSL2
wsl --install
```

**Native Windows (experimental).** The CLI smoke tests pass under native
Windows in CI, but `ndx work` (the agent loop) has reduced native test
coverage. POSIX process-group management and shell spawning differ from
WSL/Linux behaviour; you may hit edge cases.

**Docker alternative.** A ready-made Docker image is provided in
[`.local_testing/`](.local_testing/) for running the full test suite in a
Windows Server Core container:

```sh
# macOS / Linux host
./.local_testing/run-gauntlet.sh

# Windows host (PowerShell)
.\.local_testing\run-gauntlet.ps1
```

See [`.local_testing/README.md`](.local_testing/README.md) for full Docker
usage and troubleshooting.

---

## Project layout

```
packages/
  core/            # CLI orchestrator (@n-dx/core)
  sourcevision/    # static analysis engine
  rex/             # PRD management
  hench/           # autonomous agent
  llm-client/      # vendor-neutral LLM client
  web/             # dashboard + MCP HTTP server
tests/             # monorepo-level e2e tests
scripts/           # build and CI helper scripts
.local_testing/    # Docker infrastructure for Windows testing
```

See [PACKAGE_GUIDELINES.md](PACKAGE_GUIDELINES.md) for dependency hierarchy,
gateway conventions, and zone governance.

---

## Code of Conduct

Please read the [Code of Conduct](CODE_OF_CONDUCT.md) before participating.

## License

[Elastic License 2.0](LICENSE)
