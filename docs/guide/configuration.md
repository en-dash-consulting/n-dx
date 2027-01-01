# Configuration

n-dx uses a layered configuration system across its packages. The `ndx config` command provides unified access.

## LLM Setup During Init

`ndx init` includes a guided LLM configuration flow. In an interactive terminal it presents keyboard-driven selectors (arrow keys to navigate, Enter to confirm) for both provider and model. The flow follows a strict precedence order:

1. **Explicit CLI flags** — skip all prompts
2. **Existing project config** (`.n-dx.json`) — reuse previous selections
3. **Interactive prompt** (TTY only) — ask the user
4. **Runtime default fallback** — handled by downstream packages

On re-init, if the vendor and model are already configured the LLM prompts are skipped entirely.

### Available Models

| Vendor | Model ID | Label | Default |
|--------|----------|-------|---------|
| `claude` | `claude-sonnet-5-6` | Claude Sonnet 5.6 | yes |
| `claude` | `claude-opus-5-6` | Claude Opus 5.6 | |
| `claude` | `claude-sonnet-5-5` | Claude Sonnet 5.5 | |
| `claude` | `claude-opus-5-5` | Claude Opus 5.5 | |
| `claude` | `claude-fable-5-2` | Claude Fable 5.2 | |
| `claude` | `claude-fable-5-1` | Claude Fable 5.1 | |
| `claude` | `claude-haiku-5-5` | Claude Haiku 5.5 | |
| `claude` | `claude-haiku-4-5` | Claude Haiku 4.5 | |
| `codex` | `gpt-6.2-sol` | GPT-6.2 Sol | yes |
| `codex` | `gpt-6.1-sol` | GPT-6.1 Sol | |
| `codex` | `gpt-6.2-astra` | GPT-6.2 Astra | |
| `codex` | `gpt-6.1-terra` | GPT-6.1 Terra | |
| `codex` | `gpt-6-astra` | GPT-6 Astra | |
| `codex` | `gpt-6-luna` | GPT-6 Luna | |
| `codex` | `gpt-5.5` | GPT-5.5 (API key only; retired from ChatGPT sign-in) | |
| `google` | `gemini-4-carbon` | Gemini 4 Carbon | yes |
| `google` | `gemini-4-neon` | Gemini 4 Neon | |
| `google` | `gemini-4-hydrogen` | Gemini 4 Hydrogen | |
| `google` | `gemini-3.8-flash` | Gemini 3.8 Flash | |
| `google` | `gemini-3.6-flash` | Gemini 3.6 Flash | |
| `google` | `gemini-3.5-flash-lite` | Gemini 3.5 Flash Lite | |
| `local` | _(discovered at runtime)_ | — | — |

For the `local` vendor there is no static catalog — available models are fetched
live from the running LM Studio / Ollama server at `/v1/models` during `ndx init`.
If the server isn't running, the model prompt is skipped.

Gemini's heavy tier is `gemini-4-carbon`, the standard tier `gemini-4-hydrogen`
and the light tier `gemini-3.5-flash-lite`. `gemini-2.5-pro`, `gemini-2.5-flash`
and `gemini-3.7-flash` are no longer offered: Google routes requests for them to
a different model. A project that still pins one keeps running, on whatever
Google routes it to. `gemini-3.1-pro-preview` is not a default because preview
model IDs can be renamed or withdrawn. You can still select a preview model explicitly with
`ndx config llm.google.model gemini-3.1-pro-preview .`.

The model catalog is curated and local — init works offline without querying vendor APIs. Unknown model IDs are accepted with a warning, so you can use models not yet in the catalog.

### Non-Interactive (Flag-Based) Configuration

Three flags control LLM selection without prompts:

| Flag | Description |
|------|-------------|
| `--provider=<claude\|codex\|google\|local>` | Set the active LLM vendor |
| `--model=<model-id>` | Set the model for the active vendor |
| `--claude-model=<model-id>` | Set the Claude model (independent of active vendor) |
| `--codex-model=<model-id>` | Set the Codex model (independent of active vendor) |

Examples:

```sh
# Fully non-interactive init (CI / scripting)
ndx init --provider=claude --model=claude-sonnet-5-6 .

# Configure both vendors in a single call
ndx init --provider=claude --claude-model=claude-sonnet-5-6 --codex-model=gpt-6.2-sol .

# A lone vendor-specific flag implies the provider
ndx init --claude-model=claude-opus-5-6 .   # implies --provider=claude
```

**Flag rules:**

- `--model` cannot be combined with `--claude-model` or `--codex-model` (ambiguous target vendor).
- `--claude-model` and `--codex-model` can be used together. When both are present without `--provider`, the active vendor falls through to existing config or the interactive prompt.
- A lone `--claude-model` implies `--provider=claude`; a lone `--codex-model` implies `--provider=codex`.

### Config Keys (`.n-dx.json`)

LLM settings are persisted under the `llm` namespace in `.n-dx.json`:

| Key | Type | Description |
|-----|------|-------------|
| `llm.vendor` | `"claude"` \| `"codex"` \| `"google"` \| `"local"` | Active LLM vendor |
| `llm.claude.model` | string | Claude model ID |
| `llm.codex.model` | string | Codex model ID |

Example `.n-dx.json` after init:

```json
{
  "llm": {
    "vendor": "claude",
    "claude": {
      "model": "claude-sonnet-5-6"
    }
  }
}
```

### Robot Wrangler (dashboard)

The dashboard's **Robot Wrangler** settings page (the cog in the bottom bar) edits the same LLM keys. It reads top to bottom:

1. **Vendor** — Claude, Codex, Gemini or Local, with each vendor's readiness.
2. **Connection** (**Server** for Local) — CLI or API per provider; for Local, the server profiles, host and port, and a connection test.
3. **Models** — the model for each tier (Primary, Standard, Light).
4. **If a run fails** — the failover chain.
5. **Review** — Off, Self review or Pair review. Pair review has the other vendor's CLI read the diff in a fresh session and report findings without editing any file. Below them, the [quick review](#quick-review-experimental) switch and its number of reviewers.

A run card beside the sections shows what a command will use and whether its credentials check out. The save bar at the bottom lists what will change; **Discard** reverts it and **Save** stays disabled until something has. At widths under 768px the vendor cards drop from four columns to two; under 640px tier rows and review cards stack.

::: tip .codex/config.toml remains MCP-only
Model configuration lives in `.n-dx.json`, not in `.codex/config.toml`. The Codex config file is used exclusively for MCP server definitions (stdio transport). `ndx init` does not write model or vendor settings to `.codex/config.toml`.
:::

## LLM Vendor

```sh
ndx config llm.vendor claude .    # or: codex
```

| Vendor | Rex Behavior | Hench Behavior | Token Accounting |
|--------|-------------|----------------|------------------|
| `claude` | Shared LLM client; API when key configured, CLI fallback | Both `api` and `cli` providers | Full support |
| `codex` | CLI or OpenAI API, selected by authentication mode | Both `cli` and direct Responses `api` providers | Request usage on API; reported CLI usage |

For direct OpenAI tasks, use `n-dx work --provider=api --model=gpt-6.2-astra .`
with `llm.vendor=codex` and OpenAI API authentication. The agent codec supports
`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-sol` and `gpt-6-astra`; other model pins are refused, not replaced.
`hench.provider=cli` with `llm.codex.auth=api` remains CLI execution authenticated
with an API key. Direct API runs support diff approval; CLI self/pair review
remains unavailable on this path.

Direct OpenAI API failover is opt-in (`llm.autoFailover=true`, off by default).
Starting from the selected OpenAI model, a run can try the configured Codex light
model, then Claude standard, then Claude light. Each selection is consumed once
across the run, including successful tool turns. Unsupported OpenAI fallback
models are skipped; the codec's supported models do not expand. Claude needs its
own API credentials. No attempt uses a CLI or changes saved vendor/model settings.
Authentication, unavailable-model, rate-limit, network and timeout errors can
advance the chain; refusals, malformed output, budget limits and caller cancellation
stop it. Exhaustion restores the original selection and error. Usage and switch
diagnostics identify the effective provider/model.

Each attempt in this OpenAI-origin chain, including Claude fallbacks, has a whole
request deadline: two minutes plus the configured `hench.maxTokens` budget at ten
tokens/second (rounded up to seconds), clamped to 10–30 minutes. For 8,192 tokens
that is 15 minutes 40 seconds. It covers response-body reads and primary-provider
retries/backoff; secondary clients have no transport retries. This deadline is
separate from retry delays, and healthy turns may exceed one minute. Caller abort
wins over a simultaneous timeout and does not trigger a switch. Cancelled OpenAI
and Claude API tasks return to pending with a `task_cancelled` event.

Stateless Responses requests include encrypted reasoning for tool-history replay.
Output-token exhaustion continues on the same model, including reasoning-only
turns, and records reported usage. No function call or opaque continuation from
that truncated turn is executed or replayed; the agent is asked to retry unfinished
tools. Other incomplete/failed statuses and malformed terminal payloads fail
safely. Context compaction still rejects truncated summaries.

## Claude Configuration

```sh
# CLI login (default)
claude login
ndx config llm.claude.cli_path /path/to/claude .

# Pin a model (default: claude-sonnet-5-6)
ndx config llm.claude.model claude-opus-5-6 .

# API mode, optional: see "API keys and auth modes" below
ndx config credentials.claude
ndx config llm.claude.auth api .
```

Claude's tiers default to `claude-haiku-5-5` (light), `claude-sonnet-5-6` (standard) and `claude-opus-5-6` (heavy), and the review model defaults to `claude-opus-5-6`. A model you configured yourself is never changed.

::: warning Opus 5.6 needs 30-day data retention
Anthropic requires 30-day data retention for `claude-opus-5-6`. An organization with zero data retention pins `claude-opus-5-5` for the heavy tier and the reviewer:

```sh
ndx config llm.tiers.claude.heavy claude-opus-5-5 .
ndx config llm.reviewModel claude-opus-5-5 .
```

A `llm.claude.reviewModel` or `llm.claude.model` set to `claude-opus-5-6`, or the `opus` alias, needs the same change.
:::

::: warning Where keys are stored
API keys live in the per-user credential store, never in `.n-dx.json` and never on a command line. `*.cli_path` values are written to `.n-dx.local.json`, which `ndx init` gitignores — never to the shared `.n-dx.json`. Every reader merges the local file over the shared one, so nothing else changes. A key an older version left in `.n-dx.local.json` moves with `ndx config credentials --import .`. One in `.n-dx.json` makes `ndx config` warn on every run and `ndx ci` fail when that file is git-tracked; store it with `ndx config credentials.<vendor>`, delete it from the file, and rotate it if it was ever committed.

A `*.cli_path` or `*.api_endpoint` in the shared `.n-dx.json` (and `llm.google.apiKeyEnv`) applies only once you trust the repository (`ndx trust accept .`): it picks the binary n-dx runs with your environment, or where your key is sent. Until then n-dx ignores it with a warning naming the field. The same keys in `.n-dx.local.json` always apply. `graview.bin`, the binary `ndx graview` runs, and `graview.app`, the product face `ndx graview serve` runs, follow the same rule; `NDX_GRAVIEW_BIN` always applies. So does `web.sidecarGithubReads: true`, which lets the Sidecar run gh with your login without a network-read card; the dashboard saves it to `.n-dx.local.json`.

Hench's `claudePath`, the fallback when no `cli_path` is set, follows the same rule: from `.hench/config.json` or the `hench` section of `.n-dx.json` it applies only once the repository is trusted, and `hench.claudePath` in `.n-dx.local.json` always does; `ndx config hench.claudePath`, `hench config claudePath` and the dashboard write it there and remove it from `.hench/config.json`. `ndx init` writes a Claude binary it finds outside `PATH` there, and moves one an older init wrote into `.hench/config.json` to the same place, with or without Claude integration and without overriding a local one; a `claudePath` you set there by hand stays.

Hench's `apiKeyEnv`, the variable the API loop sends as the Anthropic key, follows it too. A value other than `ANTHROPIC_API_KEY` from `.hench/config.json` or the `hench` section of `.n-dx.json` is listed by the trust review and used only once you trust the repository; until then `ANTHROPIC_API_KEY` is sent. `hench.apiKeyEnv` in `.n-dx.local.json` always applies, and that is where `ndx config hench.apiKeyEnv`, `hench config apiKeyEnv` and the dashboard write it.

"Always applies" holds while `.n-dx.local.json` is untracked. A repository that commits the file (`git add -f`, or a checkout that never ran `ndx init`) makes it repository config: the trust review lists it (`local-config-tracked`) with the settings it carries, and nothing in it — `guard.env.allow`, `claudePath`, `cli.claudePath`, `cli_path`, `graview.bin`, `graview.app`, `api_endpoint`, `apiKeyEnv` — applies until you trust the checkout. `ndx init` never probes a `cli.claudePath` from a tracked file. Outside a git repository nothing is tracked, so the file applies as before.
:::

### Reasoning effort

`llm.effort` sets the reasoning effort per task class, keyed like `llm.routes` (exact class names or `prd.*`-style prefixes). `n-dx config` accepts `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` and `ultra`; support depends on the model and client. Codex CLI can advertise `ultra`, while some API models support `none` or `minimal`.

Codex CLI also honors these rules, including `agent.execute` and `agent.review`. `agent.review` is effort-only: choose the reviewer with `llm.<vendor>.reviewModel` or a task’s saved `reviewTier` / `reviewModels`; `llm.routes.agent.review` does not select a reviewer. Settings shows the actual reviewer in its review section, separately from the tier table. It checks the selected binary's `model/list` catalog for the selected model's advertised reasoning efforts before sending `-c model_reasoning_effort=...`. An unsupported value, missing model, older client without effort metadata, or failed catalog probe prints a warning and leaves the client setting unchanged. A catalog entry describes client support, not account entitlement.

OpenAI Chat Completions sends a supported rule as `reasoning_effort` in both blocking and streaming requests. Its model allowlist is separate from CLI support: `ultra` is not an API effort. Unknown models and unsupported values warn and omit the field. With no matching rule, neither Codex path forces a tier/reviewer recommendation: intentional CLI/profile pins and API defaults remain in effect. Set an explicit rule to adopt a recommendation; exact task-class pins outrank wildcard rules.

```json
{ "llm": { "effort": { "prd.*": "low", "agent.execute": "xhigh" } } }
```

With no matching rule, `claude-opus-5-6` and `claude-opus-5-5` get `high` (Opus 5's API default; theirs is `medium`) and every other model gets the API default, so `claude-sonnet-5-6` runs at `medium`. A model that does not accept effort, such as `claude-haiku-4-5`, never receives it, and an unknown value is never sent; both print a warning. Claude Code CLI sends a validated explicit rule as `--effort`, without applying the API default.

## API keys and auth modes

n-dx holds the keys it needs in one owner-only file, `credentials.json` in the ndx home, shared by every project and worktree. Nothing in a repository carries a key, and no command takes one as an argument (it would land in shell history and the process list).

```sh
ndx config credentials.claude                 # hidden prompt on a terminal
printf %s "$KEY" | ndx config credentials.claude --stdin
ndx config credentials.claude --unset         # remove it
ndx config credentials .                      # backend, source and fingerprint per credential; never a value
```

**`llm.<vendor>.auth`** (in `.n-dx.local.json`) picks the credential a vendor runs on:

| Value | Meaning |
|---|---|
| `auto` (default) | API when a key is configured or exported, else the CLI login. A key held only in the store is not used: storing a key never moves a vendor off its CLI login. Google has no CLI, so for it `auto` also uses a stored key |
| `cli` | The vendor CLI login; no key or token that outranks it is used or passed on |
| `api` | A key from config, the environment or the store; a run with none stops with an error |

`ndx config llm.<vendor>.auth` writes `.n-dx.local.json`, which overrides an auth the repository commits in `.n-dx.json` and leaves that committed value in place. A committed `cli` or `auto` always applies; a committed `api` applies only once the repository is trusted. `ndx config credentials.<vendor>` changes no project's auth: set `llm.<vendor>.auth api` yourself where the key should be used. `hench.provider` still chooses hench's loop; it refuses `api` under `cli`, and under `auto` with only a stored key.

**Lookup order.** The first of these that has a key wins: the project's configured key, the exported variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `TYPESAFE_API_KEY`…), then the store. An exported `TYPESAFE_API_KEY` therefore overrides the stored one.

**A store n-dx will not read.** On macOS and Linux a store other users can read is refused, and a file that is not valid JSON or has an unknown version is ignored. `ndx config credentials` and the `jev:` line of `ndx status` name the problem and its fix (`chmod 600 <path>`) instead of reporting no key. Storing a key into a store other users could read makes it owner-only and warns you to rotate any key it held.

**`--helper`** stores a password-manager command instead of a value:

```sh
ndx config credentials.claude --helper "op read op://vault/item/field"
```

The command runs without a shell when the key is needed; its single line of output is the value, kept for the process (a failure is retried after 60 s). Quote as in a shell, but nothing expands: `|`, `;`, `&`, `>`, `<`, `$(` and backticks are refused. So is an interpreter given code to run (`bash -c`, `node -e`): an interpreter helper needs a script path. Agent runs are denied the helper's script (`node /x/get-key.mjs`), not the interpreter, which stays allowed; `--helper` prints a note saying so. `ndx config credentials --check` runs each helper and shows the fingerprint of what it returned.

**`--import`** moves keys an older version wrote to `llm.<vendor>.api_key` in `.n-dx.local.json` into the store without asking (`ndx config credentials --import .`). Without the flag, `ndx config credentials` asks on a terminal and otherwise prints that command. A vendor whose store entry is a helper is skipped and its file key stays put, so a plaintext key never replaces a password-manager setup. A key the store already holds is only removed from the file. A different stored key is replaced only when you answer yes on a terminal to a question naming both fingerprints; otherwise that vendor is skipped, and without a terminal to ask the command names the vendor and exits 1. A store that was not read (refused for its mode, unreadable or invalid) imports nothing: the command names the problem and its fix, and exits 1. When git tracks `.n-dx.local.json` (or cannot say it does not), the file is repository config: neither the prompt nor `--import` moves its keys.

Writing `llm.<vendor>.api_key` still works as an alias for `credentials.<vendor>`, but it takes the key as an argument, so prefer `credentials.<vendor>`. The value goes to the store, not the file, and any copy in `.n-dx.json` or `.n-dx.local.json` is removed. The alias and `--import` also set `llm.<vendor>.auth` to `api` when no config file sets it, as writing the key always did. An explicit value, `cli` included, is never overwritten, and a tracked `.n-dx.local.json` is left alone with the command to run. Agent runs are denied the store: the Claude CLI gets deny rules for its path and every helper's command, and hench's guard blocks the same. Three gaps remain until OS keystore backends land: an agent allowed an interpreter (`node -e`, `python -c`) can still read the store or run a helper from inside it; the Codex CLI sandbox has no path deny rule; and the Claude CLI's command rules match the literal command, so with `security` in `guard.allowedCommands` a Claude run can still reach `security find-generic-password` through an option before it (`security -q …`) or an escape (`find\-generic-password`). Abbreviations are denied: `security` runs the first subcommand the word is a prefix of, so `security find-generic` and `security f` read the keychain too, and each gets its own rule (`security f:*` and so on). A rule ends at a word boundary, so `find-certificate`, `find-key` and the other `security` subcommands stay allowed. hench's own guard refuses all of those spellings. Leave `security` out of `guard.allowedCommands` on Claude runs.

**Where a key enters a child environment.** Under `api`, the vendor CLI child gets the key in its own variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), whether it came from config, the environment, the store or a helper. Tokens the CLI would use ahead of that key or its login are removed under `cli` and whenever n-dx sets the key (`api`, or a configured key under `auto`): `ANTHROPIC_AUTH_TOKEN` for Claude, `CODEX_API_KEY` for Codex. Login variables (`CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`, `CODEX_ACCESS_TOKEN`, `CODEX_HOME`) and Bedrock and Vertex credentials pass as before; under `auto` with no configured key, an exported token passes too. A key from config, the store or a helper enters no other child environment, and a stored TypeSafe key enters none. A key you export is different: it is in the environment of the commands `ndx` spawns (rex, hench, sourcevision), which read it there. When n-dx sets the Claude key itself (`api`, or a configured key under `auto`), it also sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, so commands the agent runs through Claude Code (Bash, hooks, stdio MCP servers) do not inherit it; Claude Code keeps it for its own API calls. That scrub also removes other credential-looking variables from those commands, including ones `hench.guard.env.allow` lets through (a `DB_PASSWORD` or `DATABASE_URL` for integration tests), while hench's own test gate, which hench spawns itself, still sees them. The run log names each such variable, never its value: `CLI environment: n-dx set the API key, so Claude Code scrubs credentials from the agent's commands; they will not see DB_PASSWORD (hench's test gate still does)`. Claude Code leaves GitHub tokens (`GITHUB_TOKEN`, `GH_TOKEN`) in place, so an allowed one is not named. There is no opt-out; to give the agent's commands those variables, run Claude on its CLI login (`auth cli`) or export the key yourself under `auto` with no configured key. A key you export yourself under `auto` passes through unscrubbed. Codex has no such scrub. Its commands get the environment its [`shell_environment_policy`](https://developers.openai.com/codex/config-advanced) builds, and your `~/.codex/config.toml` can switch every filter in that policy off. So every `codex exec` n-dx spawns (agent runs, resumed runs, the cross-vendor reviewer, the auth check) passes `-c shell_environment_policy.set.<NAME>=''` for `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN`. Codex's documentation says `set` runs after the policy's exclusions (only an include allowlist runs later, and one that leaves a name out removes it), so the agent's commands see each name as empty whatever your Codex config says, while Codex itself still authenticates with the key. The overrides replace only those entries and keep your other `set` entries: the documentation does not say so, so a test checks it against the installed `codex` through `codex sandbox` (codex-cli 0.169.0). This holds in every auth mode, a key you export included. A key a custom Codex model provider reads from its own `env_key` variable is not covered.

## Codex Configuration

```sh
ndx config llm.codex.cli_path /path/to/codex .
ndx config rex.model gpt-6.2-sol .
```

## TypeSafe Jev for Judgment Calls

Some sourcevision calls are judgments, not text generation, and those go to [TypeSafe's Jev](https://docs.typesafe.ai), which answers typed questions with a probability per option instead of free-text JSON. Storing a key opts in (`ndx config credentials.typesafe`, then `--test` to prove it; an exported `TYPESAFE_API_KEY` overrides the stored one); without a key every prompt and output is exactly as before.

| Task class | Judgment | What changes |
|---|---|---|
| `code.classify` | Choice over the archetype catalog | A file's classification confidence is Jev's probability for that archetype, not a fixed 0.7. A confident `none` leaves the file unclassified; an unsure answer is **escalated** to the text classifier with the file's leading doc comment as extra evidence |
| `finding.judge` | Score for severity, Choice for category, Nouls for support and metric-paraphrase, Choices for anchor file, type and scope | Enrichment prompts stop asking the text model for `severity`, `category`, `type` and `scope`. Findings the evidence contradicts are dropped (support below 0.3 — this replaces the hedge-phrase regex), undecided ones (0.3–0.7) are kept with the support probability recorded as their confidence, paraphrases of pass 0 metrics are dropped, `Finding.anchors` and `Finding.confidence` are filled. The meta pass re-rates existing findings the same way instead of returning `severityUpdates` |
| `zone.judge` | Choice over deterministic name candidates, Nouls over merge-candidate pairs, two fragility Nouls per zone | Zone names are **selected** from the package name, dominant directories and dominant archetype (a `none` or spread Choice escalates to three generated names, verified by a Noul); zones the graph links are merged at ≥ 0.8 and reported as an observation between 0.4–0.6; fragility above 0.7 is a structural finding |

### The cascade

With the key present, `ndx analyze` runs the **cascade** by default: facts are computed, Jev judges them, and the text model is asked only about what a judgment left uncertain. Fragility probabilities at or above 0.7 become templated findings; a zone whose probability falls in 0.4–0.6 is **escalated** — the per-zone generative prompt runs for that zone alone (at most six zones per run, highest probability first), and its findings are then judged like any other. Zone descriptions are templated from facts. `PRIMER.md` is not regenerated in this mode (a cached one is still served).

Generation is one call per kind and off the critical path: the zones that need generated names go to the text model in one prompt, the escalated zones are narrated in one prompt, and `analyze` returns as soon as the judged results are on disk — narration continues in a detached `sv narrate` child (log at `.sourcevision/.cache/narration.log`; `manifest.narration` is `pending` until its insights and findings are merged into `zones.json`, then `done` or `failed` with a reason). Pass `--wait` to narrate before returning (CI), or run `sv narrate .` by hand to retry.

Only one narrator runs at a time. A new `analyze` stops a narrator that is still working and queues whatever it had not finished, along with its own escalations; a narrator that died without finishing is re-queued the same way, so a second `analyze` never drops narration. A failed narration *call* is not retried automatically. `ndx status` prints a line while narration is pending or after it failed, and the dashboard overview shows the same. `ndx plan` passes `--wait`, because `rex analyze` reads the zone names.

A re-run with no changes is cache hits and no text-model calls: judged state carries no zone names, a zone whose generated-name fallback already failed on the same files is not asked again, and an escalated zone narrated on the same files last time keeps its insights.

Two more judgments run over the heuristics on every keyed run, whichever mode: each warning-level pass 0 finding is asked whether it is a real problem or a detection artifact (≤ 0.3 demotes it to `info`, in between records its confidence), and the files with the most cross-zone imports are asked which zone they belong in — a confident answer for another zone becomes a `move-file` finding with `moveReason: "zone-judgment"`.

`--narrate` keeps the multi-pass generative machinery (`--full`, `--target-pass`, the meta pass); it is the whole pipeline for repositories without a key, so it is not reduced to the cascade's per-zone prompt.

```sh
ndx config credentials.typesafe   # once per user; hidden prompt
ndx analyze .              # cascade: judgments first, narration in the background
ndx analyze --wait .       # cascade, narration before returning
ndx analyze --narrate .    # the full generative pass over every zone, as before the key
ndx analyze --fast .       # no LLM at all

# Send a class back to the vendor tier, or name the route explicitly
ndx config llm.routes.code.classify light .
ndx config llm.routes.finding.judge typesafe .
```

Thresholds — 0.4 classification probability, 0.5 finding confidence, the 0.3/0.7 support bands, 0.7 paraphrase, 0.8 rescope, 0.8 merge, 0.6 generated-name fit, 0.3/0.7 heuristic bands, 0.7 move, and the 0.4–0.6 escalation band with its cap of six — live in code, not config. `enforceSeverityRules` still runs last and pass 0 heuristic findings are never re-graded. A class explicitly routed to `typesafe` without the key prints one notice naming the fallback.

### What a re-run does

A second `ndx analyze` on a changed codebase does not start over. Which zones are re-described, and which of the last run's findings are still true, are both judgments over what changed — so Jev decides them, with the hashes kept only as a free pre-filter. A zone whose files and their contents are unchanged is never asked about, so a no-op re-run still costs nothing.

**Does this zone need re-describing?** For every zone that did move, Jev is shown the previous run's insights beside the delta — files added and removed, whether the file contents changed, whether their leading doc comments changed with them, the change in each boundary crossing, and the cohesion/coupling deltas — and asked whether that alters what a maintainer would say about the zone's purpose, boundaries or risks. At 0.7 or above the zone is re-narrated (it joins the escalation set, ahead of the fragility band and under the same cap of six). At 0.3 or below its description stands untouched. In between it is kept and named in the run record as unconfirmed. Before this, a zone was re-narrated only when its *file list* changed, so a refactor that moved no files was never revisited.

**Does this finding still hold?** Each of the previous run's findings that was itself judged — it carries a `confidence` — is put to Jev against the zone's current files, their leading comments and the same delta. At 0.7 or above it carries forward unchanged; below 0.3 it is dropped as resolved and written to `.sourcevision/.cache/rerun-log.jsonl` as a `finding-resolved` entry with its text and probability; in between it carries forward with its `confidence` lowered to the probability. Pass 0 heuristic findings are recomputed every run as before, and findings from before the judgments existed keep the old rule — any change at all to the zone's content drops them. Before this, one comment edit changed a zone's content hash and dropped *every* AI finding in it.

Both questions go in one request per batch over one shared state, so a finding references the same `zones.<id>` evidence the zone's own question does — and when a zone is being re-narrated anyway, any finding Jev could not decide is named in that same narration call to confirm or refute, rather than costing a call of its own.

The counts land on `manifest.lastAnalysis.rerun` (`zonesJudged`, `refreshed`, `findingsJudged`, `carried`, `resolved`, `uncertain`) and in `analyses.jsonl`, and the CLI prints one `[rerun]` line. Without a TypeSafe key none of this runs and the hash rules decide exactly as they did before. Thresholds — the 0.3/0.7 refresh bands and the 0.3/0.7 still-holds bands — live in code, not config.

### What a run records

**Partition review.** A zone partition is reused when the analysis inputs are unchanged, and otherwise used to seed the next one. Before either happens it is checked. A partition where at least 40% of zones hold two files or fewer is rejected outright. When the signals are only borderline (20% small zones, or a quarter of ids with a numeric suffix like `routes-7`), Jev is asked one question about the whole map, and a probability of 0.3 or below rejects it. A rejected partition is re-derived from scratch with no stability bias, and only zones with at least 80% file overlap keep their old id and name. The review is stored as `zones.partitionReview` and `manifest.lastAnalysis.partition`, and happens at most once per input fingerprint, so a project whose fresh partition is no better does not re-partition on every run. A sourcevision upgrade therefore reaches a stale partition without `sv reset`. The partitioning algorithm's version is stored as `zones.algorithmVersion`. A partition from another version is re-derived without stability bias, and names chosen earlier carry over to the new zones.

**Route-aware zones.** React Router/Remix (`react-router.config.*`, `app/routes.ts`), Next (`next.config.*`) and SvelteKit (`svelte.config.*`) route roots are detected from the file list and recorded as `projectProfile.routeConventions`. Route directories (`routes`, and containers like `app/routes/apps/`) never name a zone. Each route feature's files are grouped together rather than by the shared components they import, and the route a zone serves is offered as its name.

**Balance.** A subdivision whose largest child keeps 70% or more of its parent is rejected. It is retried at a finer Louvain resolution, then by directory; if neither balances, the zone keeps no sub-zones. A top-level zone above `max(2 × maxZonePercent, 30%)` of files without a balanced subdivision makes the partition borderline. Test files in a nested `__tests__`/`tests` directory form one zone per parent directory (or per suite for a `tests/<suite>/` root). The iso map draws balanced sub-zones as tiles on their parent's top face.

**Areas.** Above the zones, `zones.areas` groups them into 4–10 areas. The grouping starts from structure: route-container children like `app/routes/apps/*` begin together, and in a monorepo each package root is its own area. The rest are merged by import weight, with no area allowed past about 35% of files while another merge is possible. Test zones join the area whose code they mostly import; a suite spread across areas goes to a Tests area. An area whose name would only be a combination of its members is named by Jev, or by the background narrator when no candidate fits. The iso map opens on the areas, with each area's zones as tiles. Double-clicking an area, or **Expand here**, expands it in place: its zones appear on a platform where the area was, and several areas can be open at once. Zones with tiles on top expand the same way into their sub-zones, as deep as the analysis goes. A zone of 30 or more files is subdivided whenever the split is balanced, and sub-zones are named like zones. **Open on its own** shows one area by itself, and the URL hash keeps you there across reloads.

**Ids.** A numbered zone id (`routes-7`) with a chosen name takes its id from the name. The old id stays in `previousIds` and still resolves in pins and `get_zone`.

Every `ndx analyze` writes `manifest.lastAnalysis` — mode (`fast` · `generative` · `narrate` · `cascade`), wall-clock per phase, and calls, tokens and time per LLM task class, so you can see which model answered what and how long it took (a class served by two vendors in one run, such as `code.classify` with its escalations, appears once per vendor). The same record is appended to `.sourcevision/.cache/analyses.jsonl` (last 200 runs). Jev answers are cached in `.sourcevision/.cache/judgments.json`, keyed by the question and only the slice of state it references, so a re-run re-asks only what changed; the CLI's token report shows hits and misses. While a run is in progress it also keeps `.sourcevision/.cache/analyze-progress.json` current — phase, enrichment pass, batch k of n, and LLM use so far — and marks it complete or failed when it ends; the dashboard reads it for runs started from a terminal as well as its own. These cache files are machine-local and safe to delete.

## Hench Configuration

```sh
ndx config hench.provider api .     # api or cli (api requires claude vendor)
ndx config hench.maxTurns 30 .      # max tool-use turns per task
ndx config hench.maxTokens 100000 . # token budget per task
```

Configuration is stored in `.hench/config.json`.

The test gate can be scoped and its flakes absorbed with `hench.testGate.command` (with `{base}`) and `hench.testGate.rerunCommand` (with `{suites}`). Set them in `.n-dx.json`; see [Completion Waits for the Test Gate](../packages/hench.md#completion-waits-for-the-test-gate).

`hench.testGate.maxWorkers` (a positive integer) caps the vitest workers of the test commands hench runs. Unset by default, which changes nothing. When set, hench passes it as `NDX_TEST_MAX_WORKERS` to the test gate and its re-run, the post-task tests, the completion test run and the agent's shell, so a suite the agent starts is capped too. A lower `NDX_TEST_MAX_WORKERS` already in the environment wins. It only helps in a project whose vitest configs read that variable (n-dx's do). An invalid value is refused by `ndx config`. For several worktrees gating at once, prefer `hostSlot` below; the cap is for test runs the slot does not cover, such as the agent's own shell commands or a machine that leaves the slot off.

```sh
ndx config hench.testGate.maxWorkers 2 .
```

`hench.testGate.hostSlot` (boolean, default `false`) makes hench admit one test run at a time per OS user on the host. The slot is shared by every hench process and every worktree, so several worktrees gating at once queue instead of each claiming the machine; it is the recommended setting when several worktrees run on one machine. It serializes the test gate (each attempt and the re-run), the post-task tests and the completion test run. It does not serialize an agent's own shell commands, such as a suite it starts itself; only `hench.testGate.maxWorkers` bounds those. While a run waits it prints who holds the slot, and the run record keeps the wait (`queueMs`) apart from the run time (`executionMs`). The slot is a directory under `<ndx home>/validation-slot/`, named after a hash of the machine id (the hostname when none can be read), so a network change that renames the host does not split it. With it off, nothing is created and nothing changes.

```sh
ndx config hench.testGate.hostSlot true .
```

How many runs the slot admits at once is a property of the machine, not the project, so it is set in the environment rather than in `.n-dx.json`: `NDX_VALIDATION_SLOTS`, a whole number from 1 to 64. Unset or empty means 1. Any other value (`0`, `-1`, `2.5`, `abc`, `65`) is warned about once per run and read as 1. Export it in your shell profile so every terminal, Claude and Codex session on the machine inherits it; hench passes it on to the test commands it runs and to the vendor CLI session. Pair it with `NDX_TEST_MAX_WORKERS` so the runs together fit the cores, for example 3 runs × 4 workers on a 10-core machine:

```sh
export NDX_VALIDATION_SLOTS=3
export NDX_TEST_MAX_WORKERS=4
```

With more than one slot, each extra run holds a `lane-<k>` subdirectory of the slot directory, and a waiting run lists every holder. `scripts/run-all-tests.mjs` in the n-dx repository reads the same variable.

`hench.projectSkills` names project skills an agent should follow during `ndx work`, by directory name under `.claude/skills/` or `.agents/skills/`. A run cannot invoke a skill by name, so each run's system prompt lists the named skills by path and tells the agent to read the file before the work it covers. The setting is opt-in because those directories also hold operator workflows such as `ndx-work` that a running agent must not follow:

```sh
ndx config hench.projectSkills '["ndx-release-notes"]' .
```

### Escalating a stuck task

After `hench.maxFailedAttempts` consecutive failures a task is skipped as stuck. With escalation on, a task that keeps failing first gets an attempt on a stronger vendor or model:

```sh
ndx config hench.escalation.enabled true .
ndx config hench.escalation.vendor claude .     # claude, codex, google or local
ndx config hench.escalation.model <model> .     # optional; unset means that vendor's configured model
ndx config hench.escalation.after 2 .           # failures before escalating (default 2)
ndx config hench.escalation.maxAttempts 1 .     # escalated attempts before the task is stuck (default 1)
```

The escalated attempt runs on the vendor's CLI when it has one, else its API, and logs one line naming the task, the reason and the vendor/model. Only when the escalated attempts also fail is the task skipped as stuck. An explicit `--model` flag turns escalation off for that run, and a task's saved `run` block still outranks `hench.escalation.model`. The run record carries an `escalation` entry, and `ndx work --task=<id> --resolve .` reports whether the next attempt would be escalated.

### Review modes

`hench.review.mode` sets how `n-dx work` reviews a task's diff before it is committed.

| Mode | What it does |
|------|--------------|
| `off` (default) | No review. |
| `self` | The executing vendor reviews its own work, as `--review` does. The CLI resumes the work session when eligible; otherwise the reviewer starts fresh with task context. |
| `pair` | The other vendor's CLI reviews the diff in a fresh session and reports findings without editing any file. |

**Self-review sessions.** Claude CLI resumes the captured work-session ID when
available, including when the review model differs from the work model. Codex
CLI resumes only when the selected binary supports resume and the explicit model,
worktree, branch and execution identity still match; a different review model,
missing ID or unavailable identity starts a fresh reviewer. Vendors without
resume support also start fresh. Pair mode always gives the reviewer a fresh
session independent of the executor's transcript.

```sh
ndx config hench.review.mode pair .       # off, self or pair
ndx config hench.review.vendor codex .    # the pair reviewer; unset means the other vendor
ndx config hench.review.rounds 2 .        # fix rounds, 1-3 (default 2)
ndx config llm.codex.reviewModel <model> . # the reviewer's model, per vendor
```

Pair review needs a CLI on both sides: the executor and the reviewer must each be `claude` or `codex` running on the CLI provider, and the reviewer must not be the executor's own vendor. Otherwise `ndx config` and the dashboard refuse the setting.

**Findings.** Must-fix findings go back to the executor, whose own session is resumed to fix them. The task's validation runs again, and a fresh reviewer checks again, for up to `hench.review.rounds` rounds. A must-fix finding still open after the last round fails the review. Lesser findings are not fixed: they are captured to the PRD as new items. `--review-mode=<off|self|pair>`, `--reviewer=<claude|codex>`, `--review`, `--no-review` and a task's saved `run.reviewMode` / `run.reviewVendor` / `run.review` outrank the project setting, in that order; `ndx work --task=<id> --resolve .` shows which key supplied each value.

**Per task.** A task can save its own `reviewMode` and `reviewVendor` in its `run` block, so one task is pair-reviewed by a chosen vendor whatever the project default is. A saved value that cannot be honoured is skipped with a warning and never stops a loop: a `reviewVendor` equal to the executor's vendor falls back to `hench.review.vendor`, then the executor's other vendor; a `reviewMode` of `pair` on an executor with no CLI counterpart, or on the API provider, falls back to the task's `run.review`, then the project. A reviewer or mode typed on the command line is refused instead.

### Files git ignored before the run

`ndx work` does not stage, commit or delete a file git ignored before the run, with or without quick review, and no quick reviewer is shown one. When the task or its tests take the ignore rule out, or move or copy the file out of its reach, and git shows it as uncommitted, the task is not completed and a loop stops. The error names the file, and the name it had if that changed: put the rule or the file back, or commit the file yourself if it belongs in the repository, then complete the task. A file the agent committed itself is left as it is.

Such a file is recognised:

- by its path, whatever it holds now;
- after a move or rename, under any new name, as long as the file system reports birth times (most do);
- after a move, when a tool then wrote it again (`git stash`, `sed -i`), under any new name: the original is gone and a new file has the bytes it had before the run;
- as a copy, when a new file has the same name and the same bytes as the original, and the original is still where it was. An original that is a link counts with the file it points to.

Bytes the starting commit already holds, such as a licence, are not private, and an empty file is not matched. A new file that the project's build copies or links into an ignored folder is the task's own work, and is committed: the build wrote the ignored one last.

Not recognised, and so treated as the task's own work:

- a copy under another name while the original is there, or with contents that differ from the original;
- a copy whose original was written again or touched after it, or was replaced by a new file and then linked instead of copied: that looks like a build;
- a moved file whose contents a tool then changed by writing a new file, or that was written again while another file took its old name;
- a moved file over 1 MiB that was written again, or one past the first 32 MiB of ignored files, smallest first: their contents are not read at the start;
- a file moved over one that was there before the run;
- a file moved or copied out of a folder protected as a whole (below).

Check the diff of a task that handles such files.

The reverse can happen too: the task is refused although the named file is its own work. That is so when an ignored build output from an earlier attempt already holds the new file's bytes and the build did not write it again, or when the task deleted an ignored file and added a new one with the same bytes. Commit the named file yourself, then complete the task.

A new file the task adds to a folder git used to ignore is the task's own work, and is committed. Only the files that were in the folder before the run are protected. A folder that is a repository of its own, cannot be read, or holds more than 1,000 entries (`node_modules`, for example) is protected as a whole, new files included; so is a folder not fully read once 20,000 entries were recorded in all.

### Quick review (experimental)

Quick review is experimental while it is piloted in the n-dx repository, and its settings and flags may change. When it is on, after a task validates and before any review pass, several fresh reviewers read the task brief and the diff at the same time. Each is one model call, run in an empty folder; new files the run has not committed are shown with their contents, a new symlink as its own text and never its target, changed test files by name only, and a diff too long for the reviewers is cut between files, naming the ones left out. A tracked file that already held changes before the run (`--allow-dirty`) is named and never shown, even if the task changed it too. If a file with work from before the run is gone afterwards, the task may have moved it, so every file the task added is named and not shown.

A file git ignored before the run is named and never shown either, even if the task takes the ignore rule out or commits the file. When git cannot report the working tree before the run or the change after it, a new file cannot be read, or the run ends on another branch, no reviewer starts and the run summary says why.

**When to use it.** Quick review is a first pass and does not replace an adversarial review. Use it alone for small, everyday tasks that would otherwise get no review. Add a [self or pair review](#review-modes) when a missed bug would be costly, such as in security, data or shared code: quick review runs first, and the review pass then reads the result.

**What it adds.** When the finished step was replayed on six past n-dx pull requests, it added about $1.60 and three minutes a change, from $0.72 to $2.54. It removed 18 of 53 known bugs and missed its bar of 20. That is a measurement on one repository and one model, not a promise; [Quick Review Trials](../analysis/quick-review-trials.md) has the method, results and limits. hench has since stopped caching the one-call reviewers and shortened the fix session's cache, which would bring [the same calls to about $1.15](../analysis/quick-review-trials.md#what-a-shorter-cache-would-have-cost).

**Claude or Codex.** Quick review runs on the executor's vendor, and hench can enforce less on Codex:

| Vendor | Reviewers and the check | The fix session |
|--------|-------------------------|-----------------|
| Claude | No tools: they see only what hench sends. | Only the Read, Edit, Grep and Glob tools and no MCP server, so it cannot run a command or commit. |
| Codex | Asked to judge only the change they are sent, but they have a shell, in a read-only sandbox without network: they can read other files and change none. | Told not to run commands, but it has a shell in its sandbox and could commit. |

If the Codex fix session commits, hench reports the commit and leaves it in the history. Undoing the fix does not remove it: a later commit puts the files back. So on Codex you can get a commit you did not approve; if you have to approve every commit, use Claude.

**The fix.** Every must-fix and should-fix finding, from all the reviewers, goes to one fresh session of the executor's vendor and model. It checks each finding against the code, fixes the real ones, and gives a reason for each one it skips; findings below should-fix are dropped. When no finding is must-fix or should-fix, no fix session starts.

Hench commits the session's changes with the task's work, or on their own with the run's trailers when the work was already committed. When the tree held changes outside the PRD before the run (`--allow-dirty`), the checkout moved to another branch since, or git now shows a file it ignored before the run, no fix session starts: the findings are deferred and the summary says why. A self-mode review pass that follows is told which files the fix changed.

A finding the session could not settle (it did not start, its answer could not be read, or the answer left the finding out) is deferred with that reason, and `hench review pending <run-id>` lists it. The session also says which findings report the same problem: the run record keeps them all, and the summary, `hench review pending` and the dashboard count and list each problem once.

**The check.** When the fix changed a file, the task's validation runs again, and then one more reviewer, on the same model, sees the task brief, the findings and only what the fix changed.

Validation runs the project's own test command, `test` in the rex config (`ndx config rex.test "<command>" .`). With none set, hench only checks that something changed, so the last reviewer and the full test gate are all that check the fix. Set one before you turn quick review on.

The fix gets one repair, for a failed validation or for a must-fix finding of the check, whichever comes first; validation and the check then run again. If either still fails, hench undoes the fix: it puts back every file the fix touched and whatever Codex staged, keeps the task's own work, defers the findings the fix had handled, and runs validation once more. What the undo took out, with any later edit to those files, is saved first to `.hench/reviews/<run-id>-quick-undone.patch`; the summary names it. The undo does not reach files git ignores: git does not show an edit to one, so it stays. The fix session is told not to edit them.

A file git ignored before the run or the fix and shows now, whether the fix or validation made it visible, counts as a failed validation, and so does a fix's edit of one the task committed; if validation shows one again after the undo, the run ends as failed and commits nothing more.

A should-fix finding of the check is deferred and starts no further fix. When the check cannot run (a cost limit, the token budget, a failed call), a finished fix is kept because validation passed, and the summary says it was not checked. Read such a fix yourself before you rely on it. A fix whose session did not finish (it crashed or hit a usage limit) may be half written, so it is undone unless its check ran and passed.

**Kept, undone or held.** A fix that passes is kept and committed. When the full test gate fails with it, the fix is undone as above and the gate runs once more. A fix is held instead when undoing it is not safe or the run was stopped too early. The run then ends as failed, hench commits none of the fix's files and the task is not completed; the files stay as they are for you to look at, what the task had staged of them stays staged, and the error names them and the patch with their changes, when it could be saved. A commit the Codex session made stays, so look for the fix in the last commit, the index and the working tree. A fix is held when:

- it cannot be undone, its changes cannot be saved before an undo, or the checkout moved to another branch after it started;
- the full test gate fails and a later review pass changed the same files, so the two changes cannot be told apart. At a terminal you are asked first, and a re-run that passes completes the task; skipping the gate does not. Repairs the review made in other files are handled as after any failed gate;
- you stop the run while the fix session works, whatever passes afterwards;
- you stop the run before the full test gate passes with the fix. When that gate is skipped (`--skip-test-gate`) or finds nothing to test, validation and the check must both have passed instead, with no later review change to the same files.

On the Claude CLI, hench sets `DISABLE_PROMPT_CACHING=1` for the reviewers and the check, and `FORCE_PROMPT_CACHING_5M=1` for the fix session and its repair.

While the step runs, `quickReview.stage` on the saved run record is `reviewing`, `fixing`, `testing` or `checking`.

A reviewer that fails, replies with no usable report or reports a malformed finding is skipped; when none reports, the task still completes and the summary says the quick review did not run. The fix session's and the check's tokens are charged to the run and counted in the quick review's cost and by the cost limits. The fix session has the run's turn cap, and a reached token budget stops the next quick review call without failing the task.

```sh
ndx config hench.quickReview.enabled true .   # true or false (default false)
ndx config hench.quickReview.reviews 3 .      # reviewers at once, 1-5 (default 3)
```

The first of these that is set decides whether it runs: the flag, then the task's saved choice, then the project setting, then off.

`--quick-review` and `--no-quick-review` turn it on or off for one run; passing both is refused. A task can save its own choice as `quickReview` (true or false) in its `run` block.

The reviewers use the review model: `llm.<vendor>.reviewModel`, then `llm.reviewModel`, then the vendor default.

Quick review needs the CLI provider: on the API provider `--quick-review` is refused, and a saved or configured `true` is skipped with a warning. `ndx work --task=<id> --resolve .` reports whether the step runs in `resolved.quickReview`, with a `skipped` value when the API provider turned it off, and the number of reviewers in `quickReview.reviews`.

In the dashboard, Robot Wrangler's Review section has the switch and the number of reviewers, and Prepare task turns quick review on or off for one run or saves the choice on the task. On the API provider both show it disabled, with the reason.

### Agent prompt file

Instructions every n-dx agent should follow go in one Markdown file: `.ndx/agent-prompt.md` (on the legacy layout, `.n-dx-agent-prompt.md` at the project root). Its text is appended, under a `## Project instructions from <path>` heading, to the system prompt of every `ndx work` run (CLI and API providers), the run's reviewer, and the dashboard Sidecar. An absent or empty file changes nothing.

```sh
ndx config agent.promptFile docs/agent-instructions.md .   # use another file, relative to the project root
```

The path must stay inside the project; one that escapes it (`..`, an absolute path, a symlink out) is ignored with a warning and the default is used. Agents receive at most 32 KB of the file: a longer one is truncated and `ndx work` warns. Edit it from the dashboard under Settings › Workflow › Agent prompt, which reads and writes `GET`/`PUT /api/agent-prompt`. rex and sourcevision's one-shot model calls (`ndx plan`, `ndx analyze`) do not read it: they have no system prompt, and their output is a fixed JSON shape.

## Short titles

Outside an item's open detail panel the dashboard shows its short title (ten words or fewer) when it has one, and its full title when it does not. Rex has the model write the short title, so long titles stay readable in lists:

- `rex analyze` and `ndx plan` get it from the call that proposes the work.
- `rex add`, `ndx add`, Quick Add, MCP `add_item` and the dashboard's add forms ask the light-tier model once, after the item is saved, and only when the title runs past ten words. Quick Add's preview drafts it in the call that drafts the summary.
- A title edit (`rex update --title`, MCP `edit_item`, the detail panel) removes the stored short title and asks for a new one the same way. A short title given in the same edit is kept instead.

The add or edit never waits on the model and never fails because of it: with no vendor configured, a failed call, or a name another open item already shows, the item has no short title and shows its title. A short title you give yourself (`--short-title`, `shortTitle`) is always stored as given.

```sh
ndx config rex.generateShortTitles false .   # stop writing them (default: true)
```

Off, no create or title edit calls the model for a short title and the analyze prompts stop asking for one. Existing short titles stay. `ndx config` writes the key to rex's `config.json`; the dashboard's Settings › Workflow › PRD writes it to the `rex` section of `.n-dx.json`, which wins when both set it. The value must be `true` or `false`.

### Scanning the code for product areas

Plan › Product areas has a **Scan code for areas** button. It suggests areas for the product map from the SourceVision analysis (its area grouping, else its zones), or from the package and source folders that hold source files when no analysis has been run. It makes no model call and never suggests an area the map already has. An area that only looks like one on the map is listed unticked for you to decide, and is never added by the scan on its own. A scan suggests at most ten areas; scan again for the rest. It adds each area with one starting capability so changes can be placed on it. The button's menu holds **New area**, for one area typed by hand.

`rex.areaScan` decides what the scan does with what it finds. Set it on the dashboard's Settings › Workflow › PRD, or in the `rex` section of `.n-dx.json`:

| Value | What the scan does |
|-------|--------------------|
| `propose` (default) | Lists the areas for review. Only the ones you leave ticked are added. |
| `write` | Adds every area it found at once. |

## Web Server

```sh
ndx config web.port 8080 .         # dashboard port (default: 3117)
ndx config web.sprintDays 10 .     # sprint length, in days, for Work's statistics (default: 14; 1-90)
```

Stored in `.n-dx.json` at the project root.

**Sidecar context ceiling.** A Sidecar turn that ends above its session's ceiling checkpoints: the agent writes typed notes to the session ledger, and the next turn starts a fresh vendor session from the lens packet, the ledger and the last two exchanges. The ceiling is in tokens, per session scope:

```json
{ "web": { "sidecarContextCeiling": { "worktree": 100000, "hub": 40000 } } }
```

Those are the defaults. A value that is not a positive integer is ignored.

## Feature Toggles

Dashboard features are switched in the dashboard's Features settings page or under `features` in `.n-dx.json`. Storing `false` turns an on-by-default feature off, and its routes then refuse. A static export has no server, so it shows none of the features that need one.

| Key | What it does | Default | Cost |
|-----|--------------|---------|------|
| `web.sidecar` | The Sidecar drawer: conversations with your Claude or Codex CLI from the dashboard, with lenses that attach the page you are on | On | Each turn spends tokens through the vendor CLI, only when you send one |
| `sourcevision.ask` | The Ask page, which answers questions about the project from the existing analysis, and the **Explain** buttons on Problems and Suggestions | On | Each question is one LLM call, only when you ask one |
| `rex.placementDraft` | Shows **Draft with the model** in an Inbox change's placement form while the Sidecar is off; with it on, **Place with Sidecar** takes its place | Off | Each draft is one LLM call on the `prd.place` model class |
| `hench.readyNext` | Shows Ready next on Live: tracks of ready tasks that can run side by side, each with its command and a reason for every task in or out | On | None: the plan is `ndx work --plan-queue`, from fixed rules; it starts no run |
| `git.branchHealth` | Shows a health strip on each Workspaces card: ahead/behind its base, files predicted to conflict, stack containment and failing PR checks, expanding to the full status, with each conflict's class and offered fix. Files a command regenerates are declared as `web.generatedFiles: [{ "paths": [globs], "command": [argv] }]` | On | None: git and, when `web.sidecarGithubReads` is true, gh, by fixed rules; nothing in the worktree changes |
| `hench.runVerdict` | Shows a verdict banner at the top of a task's detail panel when its latest run did not complete: readable class, summary, first next action, attempt n of 2 | On | None: the verdict is the run record's `diagnosis`, from fixed rules (`hench runs diagnose`) |
| `rex.showTokenBudget` | Shows budget percentage and remaining capacity on task rows and in the detail panel; off, only non-zero usage badges show | Off | None |
| `git.failForward` | Commits at the end of every run, loop iteration and settings change, staging only the paths that step touched, with a fixed message per kind; never pushes | Off | None |
| `git.autoCommitGenerated` | Commits the tree automatically when every uncommitted file came from one tool (all PRD files, or all SourceVision output); never pushes | Off | None |

Each key is nested under its package, one object per dot. This turns the token budget on and Ask off:

```json
{ "features": { "rex": { "showTokenBudget": true }, "sourcevision": { "ask": false } } }
```

A flat dotted key such as `{ "features": { "rex.showTokenBudget": true } }` is not read, and the feature keeps its default. `ndx config features.rex.showTokenBudget true .` writes the nested form for you.

The server enforces the toggles that spend tokens: with `sourcevision.ask` off its endpoints refuse, and with `rex.placementDraft` off the draft endpoint refuses. A draft never writes. It fills the form, and nothing is placed or proposed until you press **Place** or **Propose**.

## CI: Restricted Imports

`ndx ci` can hold a module to the files allowed to import it — for example, all
process spawning through one wrapper. Add rules under `ci.restrictedImports` in
`.n-dx.json`:

```json
{
  "ci": {
    "restrictedImports": [
      { "module": "node:child_process", "allow": ["src/lib/exec.ts", "scripts/release.js"] }
    ]
  }
}
```

- `module` — the import specifier to restrict. `child_process` and `node:child_process` are one module.
- `allow` — file paths, relative to the project root, that may import it. Omit it to allow none.
- `excludeDirs` — optional directories, relative to the project root, that the step never scans, for every rule.

The architecture-policy step fails on any other file that imports the module
(`import … from` or `require()`), naming the file, the module and the rule
(`ci.restrictedImports[0]`). Allow the file by adding it to that rule's `allow`
list. In a git repository the step scans the files git would commit — tracked
and untracked, never gitignored — so build output and agent worktrees
(`.claude/worktrees/`) are left out; outside git it walks the directory. Test
files and `test/` / `tests/` directories are exempt, as are `node_modules`,
`dist`, `.git` and every rule's `excludeDirs`. Outside git, a directory the
walk cannot list (a database bind mount owned by another user, a
`lost+found`) fails the step, since its sources went unread: make it
readable, add it to a rule's `excludeDirs`, or run `ndx ci` inside a git work
tree. An `excludeDirs` entry that cannot be listed, or that holds a
directory at any depth that cannot be (`data/` around an unreadable
`data/db/`), is also passed to the sourcevision step as `--exclude-dir`, so
analysis does not then fail on it either; an excluded directory whose whole
tree can be listed is still analysed. A rule ndx cannot read — a missing `module`,
an unknown key — fails the step rather than being skipped, and so does a
`.n-dx.json` or `.n-dx.local.json` that is not valid JSON: the step names the
file and the parse error. With no rule configured the step reports `skipped`.

## Viewing Configuration

```sh
ndx config .              # show all settings
ndx config --json .       # machine-readable output
ndx config --help .       # show all available keys
```

## Configuration Files

| File | Owner | Purpose |
|------|-------|---------|
| `.rex/config.json` | Rex | PRD configuration, model settings |
| `.hench/config.json` | Hench | Agent configuration (provider, max turns, budget) |
| `.sourcevision/manifest.json` | SourceVision | Analysis metadata and version |
| `.n-dx.json` | n-dx | Project-level overrides (LLM vendor/model, web port, etc.) |
| `.ndx/agent-prompt.md` | n-dx | Instructions appended to every agent's system prompt (see [Agent prompt file](#agent-prompt-file)) |

### Assistant Artifacts

These files are generated by `ndx init` and managed by n-dx. They are safe to commit to version control.

| File | Assistant | Purpose |
|------|-----------|---------|
| `CLAUDE.md` | Claude | Project instructions. `ndx init` owns only the block between `<!-- ndx:begin … -->` and `<!-- ndx:end -->`; text outside it is yours and is kept on every re-init |
| `.claude/skills/*/SKILL.md` | Claude | Workflow skills in YAML frontmatter format |
| `.claude/settings.local.json` | Claude | Auto-approved read-only MCP tool permissions (merged, not overwritten) |
| `AGENTS.md` | Codex | Project instructions with embedded skill and MCP docs, in the same managed block as `CLAUDE.md` |
| `.agents/skills/*/SKILL.md` | Codex | Workflow skills in plain markdown format |
| `.codex/config.toml` | Codex | MCP server definitions (stdio transport) |

See [Getting Started — Assistant Surfaces](./getting-started#assistant-surfaces) for details on what each artifact contains.

## Skills used in this guide

| Skill | Source | Role in this guide |
|-------|--------|--------------------|
| `/ndx-config` | [`.agents/skills/ndx-config/SKILL.md`](./skills#ndx-config) | Interactive view, explanation, and validation of n-dx configuration settings |

For the full skill inventory and customization guidance, see the [Skills Reference](./skills).

### Codex defaults and upgrades

Unpinned Codex execution uses `gpt-6-luna` for light work, `gpt-6.2-sol` for
standard work, and `gpt-6.2-astra` for heavy work. Routine review uses Sol;
a saved `run.reviewTier: heavy` selects Astra. Explicit execution, tier,
Hench, task and reviewer model pins remain literal; upgrading or re-running
`n-dx init` does not migrate saved settings.

To retain previous defaults, pin each tier you use. `llm.codex.model` pins
standard execution only; it does not pin light or heavy work. Replace
`<model-id>` with the previous model for that slot:

```sh
n-dx config llm.codex.model <model-id> .
n-dx config llm.tiers.codex.light <model-id> .
n-dx config llm.tiers.codex.heavy <model-id> .
n-dx config llm.codex.reviewModel <model-id> .
```

`n-dx config llm.codex.lightModel <model-id> .` is also a light-work pin;
an explicit `llm.tiers.codex.light` takes precedence over it. Saved task and
Hench model overrides still apply according to the normal precedence rules.
The heavy tier pin also applies to saved `run.reviewTier: heavy` reviews,
which take precedence over `llm.codex.reviewModel`. Explicit task reviewer
models and CLI reviewer overrides still win.

These are workload recommendations, not n-dx benchmark results or proof of
account access. [Official model guidance](https://learn.chatgpt.com/docs/models?surface=cli)
was checked on 2026-11-16. GPT-5.5's retirement from ChatGPT-authenticated Codex
does not retire it from the API or API-key sessions. Retained API pins remain
usable subject to provider availability. Codex effort recommendations are not
applied automatically: client defaults remain in effect unless an explicit
supported `llm.effort` rule applies.
