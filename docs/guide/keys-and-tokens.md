# Keys and Tokens

n-dx needs one way to reach an LLM, and optionally tokens for the MCP servers the Sidecar
connects to. This page shows how to get each one, where to put it, and how to check from the
dashboard that it works. It is part of the [Dashboard Walkthrough](./dashboard-walkthrough).

[[toc]]

## Where keys live

- **Keys never go in the repository and never on the command line.** n-dx keeps them in one
  owner-only file, `credentials.json` in your n-dx home folder (`~/.ndx/` by default). Every project
  and worktree on the machine shares it.
- **You enter a key at a hidden prompt** (`ndx config credentials.<vendor>`), or pipe it in with
  `--stdin`. The command never takes the key as an argument, because an argument lands in your shell
  history and the process list.
- **Storing a key does not switch a project to it.** Each vendor has an auth mode,
  `llm.<vendor>.auth`, set per project:

  | Mode | Uses |
  |---|---|
  | `cli` | The vendor CLI's own login. No key needed |
  | `api` | A key: from the project's local config, the environment, or the store |
  | `auto` | A key if one is configured or exported, otherwise the CLI login |

- **Check what n-dx sees** at any time. This lists each credential's source and a fingerprint,
  never the value:

  ```sh
  ndx config credentials .
  ```

  ```text
  Credentials (per-user: shared by every project)
  typesafe: not set
  claude: credential store (file), fingerprint 8db2c339
  codex: not set
  google: not set

  Auth (llm.<vendor>.auth: cli, api or auto)
  claude: cli (store key held, unused)
  codex: cli
  google: api (no key: store one with ndx config credentials.google)
  ```

  `cli (store key held, unused)` means a key is stored but the project still uses the CLI login.
  Run `ndx config llm.claude.auth api .` to use the key.

In the dashboard, **Settings › Robot Wrangler** shows the same state on each vendor card
(**Ready**, **API key missing**, **Not reachable**), and on the API connection card (**Needs
ANTHROPIC_API_KEY · none found**). Its readiness list shows **Credentials valid** or
**Credentials failed**.

The full rules (lookup order, password-manager helpers, what an agent run can see) are in
[API keys and auth modes](./configuration#api-keys-and-auth-modes).

---

## Claude (Anthropic)

### Option A: Claude Code login (recommended)

No key to manage. Runs use your Claude subscription or organization through the `claude` CLI.

1. **Install Claude Code.** Follow [Claude Code setup](https://code.claude.com/docs/en/setup).
   Any of these works:

   ```sh
   # macOS / Linux / WSL
   curl -fsSL https://claude.ai/install.sh | bash
   # Windows (PowerShell)
   irm https://claude.ai/install.ps1 | iex
   # or, with Node.js
   npm install -g @anthropic-ai/claude-code
   ```

2. **Sign in:** run `claude login`, finish the browser sign-in, then check with `claude --version`.
3. **Tell n-dx** to use Claude. The setup wizard does this when you pick the **Claude** tab; from a
   terminal it is `ndx config llm.vendor claude .`.
4. **Check it in the dashboard.** In **Settings › Robot Wrangler**, the Claude card reads
   **Ready · CLI** with the version, the **Claude CLI** connection is selected, and the readiness
   list shows **Credentials valid**:

   ![Robot Wrangler: Claude ready, CLI connection, credentials valid](/walkthrough/11-robot-wrangler-readiness.png)

If `claude` is installed somewhere n-dx doesn't look, point n-dx at it with an absolute path. On
Windows, use the full path to `claude.exe`:

```sh
ndx config llm.claude.cli_path "$(command -v claude)" .          # macOS / Linux
ndx config llm.claude.cli_path (Get-Command claude).Source .     # Windows PowerShell
```

### Option B: an Anthropic API key

Best when you want usage billed to an API account, or exact token accounting.

1. **Create a key.** Sign in at the [Claude Platform, API keys](https://platform.claude.com/settings/keys)
   page, click **Create key**, name it (for example `n-dx`) and copy it. The console shows the
   key only once.
2. **Store it** at the hidden prompt:

   ```sh
   ndx config credentials.claude
   ```

   To read it from a password manager instead of storing it, use
   `ndx config credentials.claude --helper "op read op://vault/anthropic/key"`. The command runs
   whenever the key is needed.
3. **Switch the project to API auth:**

   ```sh
   ndx config llm.claude.auth api .
   ```

4. **Check it.** `ndx config credentials .` shows the store as the source. In Robot Wrangler, the
   **Anthropic API** connection card no longer says **none found**:

   | Before | After |
   |---|---|
   | ![No key found](/walkthrough/K01-claude-api-no-key.png) | ![Key found](/walkthrough/K05-claude-api-key-found.png) |

To remove the key: `ndx config credentials.claude --unset`.

---

## Codex (OpenAI)

### Option A: Codex CLI login (recommended)

1. **Install the Codex CLI.** Follow the [Codex CLI quickstart](https://learn.chatgpt.com/docs/codex/cli).
   With Node.js, `npm install -g @openai/codex` works too.
2. **Sign in:** `codex login`, then check with `codex --version`.
3. **Use it:** pick the **Codex** tab in the setup wizard, or select the **Codex** card in Robot
   Wrangler and **Save**. From a terminal: `ndx config llm.vendor codex .`.

![Robot Wrangler with Codex ready](/walkthrough/K04-codex.png)

### Option B: an OpenAI API key

1. **Create a key** on the [OpenAI API keys](https://platform.openai.com/api-keys) page
   (**Create new secret key**), and copy it.
2. **Store it, and switch the project to API auth:**

   ```sh
   ndx config credentials.codex
   ndx config llm.codex.auth api .
   ```

3. **Check it** with `ndx config credentials .`. In Robot Wrangler, the API connection card no
   longer says **Needs OPENAI_API_KEY · none found**.

---

## Google (Gemini)

Gemini has no CLI, so it always uses an API key.

1. **Create a key** in [Google AI Studio](https://aistudio.google.com/apikey) (**Create API key**).
2. **Enter it**, in one of two ways:
   - In the **setup wizard**: select the **Google** tab and paste the key into **Gemini API key**.
     The field is optional, so you can leave it empty and add the key later.

     ![The Gemini key field in the setup wizard](/walkthrough/21-wizard-google-key.png)

   - From a terminal, at any time:

     ```sh
     ndx config credentials.google
     ```

     For Google, the `auto` mode also uses a stored key.
3. **Select Gemini** in Robot Wrangler and **Save**. Until a key is found, the card reads
   **API key missing**:

   ![Gemini: API key missing](/walkthrough/K02-gemini-key-missing.png)

---

## Local models (LM Studio / Ollama)

A local server needs no key, only an address.

1. **Start a server.**
   - [LM Studio](https://lmstudio.ai/docs/developer): load a model, open the **Developer** tab and
     click **Start Server**. Its default address is `localhost:1234`, which is also n-dx's default.
   - [Ollama](https://ollama.com): run `ollama serve`. It listens on `localhost:11434`.
2. **Give n-dx the address**: fill in **Host** and **Port** in the setup wizard's **Local** tab, or
   in Robot Wrangler under **Local**. From a terminal:

   ```sh
   ndx config llm.local.host localhost .
   ndx config llm.local.port 11434 .
   ndx config llm.vendor local .
   ```

   ![The Local tab in the setup wizard](/walkthrough/22-wizard-local.png)

3. **Check it.** The Local card in Robot Wrangler reads **Not reachable** until the server
   answers:

   ![Local: not reachable](/walkthrough/K03-local-not-reachable.png)

   `ndx config llm.vendor local .` refuses to switch while the server is down, and tells you how
   to start it. See [Local server not reachable](./dashboard-failures#local-server-not-reachable).

---

## MCP connection tokens (Sidecar)

The **Sidecar** is the dashboard's chat drawer. It can call tools on MCP servers you connect, such
as an issue tracker or a docs server. You add those servers, and their tokens, in the
dashboard:

1. Open **Settings › Project** and scroll to **MCP servers**, under **Connections** in the side
   list. The section shows only while the **Sidecar** feature is on, which is the default.

   ![The MCP servers section](/walkthrough/C01-mcp-servers-section.png)

2. Click **Add connection** and fill in the form:

   | Field | What to enter |
   |---|---|
   | **Id** | A short lowercase name. It also becomes the tool prefix, e.g. `tracker.read_item` |
   | **Label** | Optional display name |
   | **Transport** | **HTTP** (a URL) or **stdio** (a command n-dx starts, with its arguments and environment) |
   | **URL** | The server's MCP endpoint (HTTP only) |
   | **Auth** | **None**, **Token**, or **OAuth (sign in)**. Token and OAuth work only over HTTP |

3. **Token:** paste it into the **Token** field. It goes to your credential store, never into a
   project file, and the form clears it once sent.

   ![Adding a connection with a token](/walkthrough/C02-add-connection-token.png)

   **OAuth:** choose **OAuth (sign in)** and click **Add**. Then use **Sign in** on the
   connection: the tab goes to the server's sign-in page and comes back to Settings when you finish.

   ![Adding a connection with OAuth](/walkthrough/C03-add-connection-oauth.png)

4. **Test** connects to the server and lists its tools without saving. A token or OAuth server can
   only be tested once it is added, because its credential isn't stored until then. **Add** saves
   the connection to the untracked local config file (`config.local.json`), never the tracked one.

Credentials for a connection you later remove or re-point stay in the store until you delete them.
They appear in the same section, with **Unset** and **Delete all**.

---

## The hub token (scripts and HTTP MCP clients)

Browsers sign in with the one-time link `ndx start` prints (see
[Sign-in needed](./dashboard-failures#sign-in-needed)). Scripts and HTTP MCP clients use a
per-user token instead. `ndx start` creates it at `auth.token` in your n-dx home folder (mode
`0600`). Send it as an `X-Ndx-Token: <token>` or `Authorization: Bearer <token>` header. The
`claude mcp add` lines that `ndx start` prints already include it. See
[MCP Integration](./mcp).

---

## Skills used in this guide

Each step in this guide also has an assistant skill, for when you'd rather do it from Claude Code or Codex than from the dashboard.

| Skill | Source | Role in this guide |
|-------|--------|--------------------|
| `/ndx-config` | [`.agents/skills/ndx-config/SKILL.md`](./skills#ndx-config) | Sets the vendor, auth mode and CLI path; points you to the hidden key prompt |

For the full skill inventory and customization guidance, see the [Skills Reference](./skills).

Back to the [Dashboard Walkthrough](./dashboard-walkthrough) ·
[Dashboard Failures and Fixes](./dashboard-failures) · [Configuration](./configuration)
