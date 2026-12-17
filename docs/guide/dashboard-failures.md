# Dashboard Failures and Fixes

These are the failures you are most likely to hit while following the
[Dashboard Walkthrough](./dashboard-walkthrough). They are grouped by topic, in the order you
meet them in the walkthrough. Each one covers what you see, why it happens, and how to fix it,
both in the dashboard and from a terminal. Command-line problems that never reach the dashboard
are in [Troubleshooting](./troubleshooting).

[[toc]]

---

## Opening the dashboard

Step 1 of the walkthrough: [open your project in the hub](./dashboard-walkthrough#_1-open-your-project-in-the-hub).

### Sign-in needed

**What you see:** the page says **Sign-in needed**, followed by one of two messages:

- "This sign-in link has expired or was already used."

  ![Sign-in needed: link expired or already used](/walkthrough/F10-signin-link-used.png)

- "This n-dx server only answers the browser tab that opened the link ndx start printed."

  ![Sign-in needed: no sign-in in this tab](/walkthrough/F11-no-signin.png)

**Why:** every account on a computer can reach `127.0.0.1`, so the hub answers only browser tabs
that signed in. The URL `ndx start` prints carries a one-time sign-in code (`?ndx_nonce=…`). It
works **once**, for **30 minutes**. The tab it opens stays signed in, and so do tabs you open from
that tab. A bookmark, a new window or a reused link is not signed in.

**Fix:** in the project's folder, run `ndx start .` again and open the new URL it prints.

To turn sign-in off on a computer only you use, add `"web": { "auth": false }` to
`.n-dx.local.json` or run `ndx start --no-auth .`. A tracked `.n-dx.json` cannot turn it off.

### Port already in use

**What you see:** `ndx start` cannot start the hub because port 3117 is taken.

**Fix:** the hub's port is `hub.port` in `config.json` in your n-dx home folder (`~/.ndx/` by
default; `$NDX_HOME` overrides it):

```json
{ "hub": { "port": 3118 } }
```

Then run `ndx start .` again. To serve a single project without the hub, on its own port, use
`ndx start --here --port=3118 .`. See also
[Port conflict with ndx start](./troubleshooting#port-conflict-with-ndx-start).

### Dashboard shows an old version

**What you see:** after upgrading n-dx, the dashboard still looks the same, or the footer shows the
old version number.

**Why:** the hub keeps running across upgrades, and each project's server reads the page when it
starts.

**Fix:** run `ndx start .` again in the project. When the running hub is a different build,
`ndx start` replaces it on the same port and every project comes back at its own address. If an
agent run or an MCP session is live, the replacement waits for the next `ndx start` after that
work ends; `--replace-hub` replaces it now. To restart a single project, run `ndx start stop .`
and then `ndx start .`.

---

## Creating and setting up a project

Step 2: [set the project up](./dashboard-walkthrough#_2-set-the-project-up), and [a brand-new project](./dashboard-walkthrough#a-brand-new-project).

### New project refused

**What you see:** the **New project** panel on the hub home shows a message under the name, and
**Create and set up** stays disabled.

| Message | Meaning | Fix |
|---|---|---|
| "That folder already exists and is not empty. Register it with `ndx start` instead." | The folder is already there, so it is an existing project, not a new one | In that folder, run `ndx start .` ([existing repository](./dashboard-walkthrough#_1-open-your-project-in-the-hub)) |
| "The name is one folder, not a path — remove the slashes." | You typed a path into the name field | Put the parent path in **Folder it goes in** and only the new folder's name in **Project folder name** |

![The folder already exists](/walkthrough/F01-new-project-exists.png)

![The name contains a slash](/walkthrough/F02-new-project-bad-name.png)

The panel always shows the full path it is checking. Read that path first; it usually shows what
went wrong.

### Initialization failed

**What you see:** on the hub card, **Initialize** turns into **Retry** with an error under it, or
the setup wizard shows a red error under **Initialize project**.

**Why:** `ndx init` checks the vendor you chose before it writes anything. The usual causes:

- the vendor CLI (`claude` or `codex`) is not installed;
- the CLI is installed but not signed in;
- the folder is not a git repository and git is not installed;
- initialization took longer than five minutes.

**Fix:**

1. Read the error. Vendor problems carry a code such as `NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED`.
   [Claude init / vendor preflight error codes](./troubleshooting#claude-init-vendor-preflight-error-codes)
   explains each code.
2. Fix it in a terminal: install the CLI, then sign in with `claude login` (or `codex login`).
   See [Keys and Tokens](./keys-and-tokens).
3. Press **Retry**, or **Initialize project** again. Initialization is safe to repeat.

If you'd rather see every prompt, run `ndx init .` in the project's folder.

---

## Trust

Step 3: [trust the configuration](./dashboard-walkthrough#_3-trust-the-configuration).

### Configuration not trusted

**What you see:** a yellow strip at the top of every page, with one of two messages:

- **This repository's execution config is not trusted**: a project you just set up or cloned.
- **This repository's execution config changed since you trusted it**: you trusted it before,
  and a tracked config file has changed since.

![The trust strip](/walkthrough/05-dashboard-home-untrusted.png)

While the configuration is not trusted, the dashboard does not run commands that depend on it.
Starting one shows this error:

![A command refused until the configuration is trusted](/walkthrough/F09-trust-changed-refused.png)

**Why:** the repository's own files decide what the agent may run: the hench guard, the test
command, the MCP servers. A clone, a fork, a pull request, or a settings change you saved can
widen them. Until you accept them on this machine, `ndx work` uses the default guard, lowers
**bypassPermissions** to **acceptEdits**, and ignores the `cli_path` and similar settings the
repository sets.

**Fix:** click **Details** to see what changed and which files were read. If you expect the
change (for example, you just saved Robot Wrangler), click **Trust this configuration**. From a
terminal, `ndx trust .` shows the review and `ndx trust accept .` accepts it.

::: tip Expect the strip after saving settings
Saving Robot Wrangler or project settings changes a tracked config file. The strip then comes
back with **changed since you trusted it**. This is expected: review it and trust it again.
:::

---

## Vendor, model and keys

Step 4: [choose the vendor and the model](./dashboard-walkthrough#_4-choose-the-vendor-and-the-model). Setting up each vendor's key is in [Keys and Tokens](./keys-and-tokens).

### Credentials failed

**What you see:** in **Settings › Robot Wrangler**, the readiness list on the right shows
**Credentials failed**, with the reason and a code:

![Credentials failed in Robot Wrangler](/walkthrough/F06-credentials-failed.png)

**Why:** before a run, n-dx starts the vendor's CLI the same way the agent will. The codes mean:

| Code | Meaning |
|---|---|
| `NDX_CLAUDE_PREFLIGHT_NOT_INSTALLED` | The CLI is not installed, or the configured file does not exist |
| `NDX_CLAUDE_PREFLIGHT_NOT_ON_PATH` | n-dx was given a command name it cannot find on `PATH` |
| `NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED` | The CLI is installed but not signed in |
| `NDX_CLAUDE_PREFLIGHT_INVOKE_FAILED` | Something was found, but n-dx could not run it |

**Fix:**

1. In a terminal, check that the CLI works on its own: `claude --version`, then `claude login`
   (Codex: `codex --version` and `codex login`).
2. If n-dx is pointed at the wrong file, point it at the right one with an **absolute path**:

   ```sh
   # macOS / Linux
   ndx config llm.claude.cli_path "$(command -v claude)" .
   # Windows (PowerShell)
   ndx config llm.claude.cli_path (Get-Command claude).Source .
   ```

   n-dx refuses a path that does not exist (`File not found`). On Windows, give the full path to
   `claude.exe`; a bare `claude` is refused.
3. Back in Robot Wrangler, press **Re-check**, or **Re-run n-dx auth**.

### No API key found

**What you see:** a vendor card reads **API key missing** (Gemini), or the API connection card reads
**Needs ANTHROPIC_API_KEY · none found** (or `OPENAI_API_KEY`):

![The Anthropic API card: no key found](/walkthrough/K01-claude-api-no-key.png)

![Gemini: API key missing](/walkthrough/K02-gemini-key-missing.png)

**Why:** an API connection needs a key, and n-dx found none in the project config, the
environment, or your per-user credential store. A key held only in the store is not used while
the vendor's auth mode is `cli`.

**Fix:** store the key, then switch that vendor to API auth. Both steps are in
[Keys and Tokens](./keys-and-tokens):

```sh
ndx config credentials.claude          # hidden prompt; the key never appears on screen
ndx config llm.claude.auth api .
ndx config credentials .               # shows where each key comes from, never the value
```

Or don't use an API key at all: choose the **CLI** connection card and sign in with the vendor's
CLI.

### Local server not reachable

**What you see:** the **Local** vendor card reads **Not reachable · localhost:1234**:

![Local: not reachable](/walkthrough/K03-local-not-reachable.png)

Switching to Local from a terminal is refused:

```text
✗ Cannot reach local LLM server at http://localhost:59999.
  Start LM Studio (or Ollama) and enable its local server, then retry.
  LM Studio: Developer tab → "Start Server". Ollama: 'ollama serve'.
  Configure host/port: ndx config llm.local.host <host> / ndx config llm.local.port <port>
```

**Why:** nothing answers at the host and port n-dx has for the local server. The default is
`localhost:1234`, which is LM Studio's port; Ollama uses `11434`.

**Fix:** start the server (LM Studio: **Developer** tab, then **Start Server**; Ollama:
`ollama serve`), then set the matching address:

```sh
ndx config llm.local.host localhost .
ndx config llm.local.port 11434 .     # Ollama; LM Studio is 1234
```

Robot Wrangler shows the same host and port fields under **Local**.

::: info Adding tickets still works
**Preview the change** and **Add to Inbox** do not need the model. Without one, the preview just
leaves out the "In plain terms" summary.
:::

---

## Starting a run

Steps 7 and 8: [commit](./dashboard-walkthrough#_7-commit-before-you-start), then [start the agent](./dashboard-walkthrough#_8-start-the-agent-and-watch-it-work).

### No Start button: the change is not placed

**What you see:** a change in the Inbox has no **Start** button. Its detail panel says
**In the Inbox. n-dx work skips its tasks until it has a place on the product map.**, and
**Work › Up next** says **Nothing actionable in the PRD**.

![Up next: nothing actionable](/walkthrough/F12-up-next-nothing-actionable.png)

**Why:** once the project has a product map (the first applied change creates it), the agent only
works on changes that are placed on a capability. An unplaced change is still waiting for someone
to decide where it belongs.

**Fix:** in the detail panel, under **Where it goes**, pick a capability, choose **Touches** or
**Amends**, and click **Place**. **Start** then appears. See
[Place the change](./dashboard-walkthrough#once-the-project-has-a-product-map-place-the-change).

![Placing a change](/walkthrough/46-place-change.png)

### Run refused: uncommitted files

**What you see:** the run does not start, and the bottom bar shows **N uncommitted** in orange.
The panel it opens says **Autonomous runs (Start Working, self-heal, etc.) refuse to start
against a dirty tree.**

![Uncommitted files](/walkthrough/42-uncommitted-panel.png)

**Why:** the agent commits its own work. If your changes were in the tree too, they would end up in
its commit.

**Fix:** in that panel, use **Stage All & Commit**, or **Ignore** for an untracked file that
should never be committed (build output, scratch files). Or commit from a terminal. **Discard…**
throws your changes away, so read the list first.

### Run refused: no sandbox

**What you see:** you click **Start** or **Start work**, and nothing starts. Under the button:

> Runs started from the dashboard are unattended, and an unattended run executes agent commands
> inside an OS sandbox. None is usable here: no sandbox backend for win32. Nothing was started.

![Run refused: no sandbox backend for win32](/walkthrough/F03-start-refused-no-sandbox.png)

**Why:** every run the dashboard starts is unattended, and n-dx runs an unattended agent's
commands inside an operating-system sandbox. Windows has no supported sandbox backend, so on
Windows, a dashboard run is always refused until you decide otherwise for that machine.

**Fix:** pick one of these.

- **Turn the sandbox off on this machine.** Click **Turn the sandbox off…**. The dialog names the
  file it writes, `.ndx/config.local.json` (`"sandbox": { "mode": "off" }`), which git does not
  track, so the change stays on this machine. Confirm with **Turn off and create the file**, then
  press **Start** again. The terminal equivalent is `ndx config sandbox.mode off .`.

  As the dialog warns, the agent's commands then **run with your full user permissions**, in every
  unattended run of this project on this machine. They are limited only by hench's guard (the
  command allowlist and blocked paths). So only do this for a repository whose configuration
  you have read and [trusted](#configuration-not-trusted). Turn it back on with
  `ndx config sandbox.mode on .`.

  ![The sandbox dialog names the file it will write](/walkthrough/F04-sandbox-off-dialog.png)

- **Run it attended from a terminal.** `ndx work --task=<id> .`, without `--auto` or `--loop`, runs
  in your terminal where you can watch and stop it. It needs the change's full id: click **Copy Link**
  in the detail panel; the id is the last part of the link (`…/prd/<id>`).

---

## During and after a run

Steps 8 and 9: [watch the run](./dashboard-walkthrough#_8-start-the-agent-and-watch-it-work) and [finish](./dashboard-walkthrough#_9-finish-completed-and-applied).

### The run failed

**What you see:** the run ends **failed** on the Live page and in **Hench Runs**.

**Why:** the run either did the work and failed a gate, or could not finish. Common reasons:

- The **test command failed** after the agent's changes. The run's details show the command,
  its exit code and the first failure.
- The **completion gate** found no changed code file, or found uncommitted leftovers.
- The **vendor failed**: credentials, rate limits, a model id the vendor doesn't know, or a local
  server that went away.
- The ticket was **too vague** for the model to finish in one run.

**Fix:**

1. Open **Hench Runs** (the **runs** indicator in the bottom bar) and open the run.
   It shows each turn, the tool calls, the validation result and the error.
2. Fix the cause. For a vague ticket, rewrite its description and **Done when** criteria to name
   the files and the test. For a vendor problem, see [Credentials failed](#credentials-failed).
3. Set the ticket back to **Pending** in its detail panel if it isn't already, and press
   **Start** again. **Settings › Robot Wrangler › If a run fails › Automatic failover** tries the
   next model in the chain on a retryable error before giving up.

### Save refused while the agent runs

**What you see:** saving settings fails with **409**, or a message that the config is in use by a
run.

**Why:** while `ndx work` runs, it holds n-dx's own config files: `.n-dx.json`,
`.n-dx.local.json`, `.ndx/config*.json` and `.mcp.json`. Changing them mid-run would change the run
under the agent's feet.

**Fix:** wait for the run to end (**Live** shows when it does), then save again. See
[Concurrency](../architecture/overview#concurrency).

---

## Skills used in this guide

Each step in this guide also has an assistant skill, for when you'd rather do it from Claude Code or Codex than from the dashboard.

| Skill | Source | Role in this guide |
|-------|--------|--------------------|
| `/ndx-config` | [`.agents/skills/ndx-config/SKILL.md`](./skills#ndx-config) | Credentials, CLI path and local server fixes |
| `/ndx-status` | [`.agents/skills/ndx-status/SKILL.md`](./skills#ndx-status) | Checks PRD and run state after a failed run |
| `/ndx-feedback` | [`.agents/skills/ndx-feedback/SKILL.md`](./skills#ndx-feedback) | Reports a failure this page does not cover, with your environment attached |

For the full skill inventory and customization guidance, see the [Skills Reference](./skills).

Back to the [Dashboard Walkthrough](./dashboard-walkthrough) · [Keys and Tokens](./keys-and-tokens) ·
[Troubleshooting](./troubleshooting)
