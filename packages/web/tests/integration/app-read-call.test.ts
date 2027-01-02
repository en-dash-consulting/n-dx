/**
 * How each AI's command is started to read a request: through the real client,
 * with a stand-in for the command that writes down what it was given.
 *
 * What was typed must reach nothing but the model: no tool, no MCP server, no
 * hook, and none of the person's or the project's settings. These arguments
 * are what holds that, so they are compared whole.
 *
 * @see src/server/app/closed-call.ts
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createLLMClient } from "@n-dx/llm-client";
import { writeFakeCli } from "../../../llm-client/tests/helpers/fake-cli.js";
import { modelFor } from "../../src/server/app/ask-model.js";
import { CantReadHere } from "../../src/server/app/cant-read.js";
import { readDashboardUsage } from "../../src/server/dashboard-usage.js";
import { removeTestDir } from "../helpers/server-route-test-support.js";

interface Call { args: string[]; cwd: string; files: string[]; stdin: string; env: Record<string, string> }

const ANSWER = '{"of":"answer","said":"Hello."}';
const SYSTEM = "You read one request about a product and reply with one JSON object. You have no tools.";
const CANARY = "do-not-show-this";

/** Writes down each call, then answers as the command would, or fails with the words in `plan.json`. */
const STAND_IN = `
  import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
  import { dirname, join } from "node:path";
  import { fileURLToPath } from "node:url";
  const here = dirname(fileURLToPath(import.meta.url));
  const args = process.argv.slice(2);
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  // What macOS and the test's own way of starting a script add is not what the call was given.
  const own = /^(PATH|HOME|USER|LOGNAME|TMPDIR|PWD|OLDPWD|SHLVL|_|LANG|LC_.*|TZ|XDG_.*|__CF.*|.*DIR|SYSTEM.*|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|.*PROFILE|.*APPDATA|PROGRAM.*|HOME.*|USERNAME|OS)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !own.test(name)));
  appendFileSync(join(here, "calls.jsonl"), JSON.stringify({ args, cwd: process.cwd(), files: readdirSync("."), stdin, env }) + "\\n");
  const plan = existsSync(join(here, "plan.json")) ? JSON.parse(readFileSync(join(here, "plan.json"), "utf8")) : {};
  if (plan.takesMs) await new Promise((done) => setTimeout(done, plan.takesMs));
  if (plan.fails) {
    process.stderr.write(plan.fails);
    process.exit(1);
  } else if (args[0] === "exec") {
    writeFileSync(args[args.indexOf("-o") + 1], ${JSON.stringify(ANSWER)});
  } else {
    const usage = { input_tokens: 1, output_tokens: 1 };
    process.stdout.write(JSON.stringify({ type: "result", result: ${JSON.stringify(ANSWER)}, usage }));
  }
`;

let dir: string;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-read-call-"));
  for (const name of ["codex", "claude", "bin", "machine"]) mkdirSync(join(dir, name));
  vi.stubEnv("CODEX_HOME", join(dir, "codex"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(dir, "claude"));
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  expect(JSON.stringify(warn.mock.calls)).not.toContain(CANARY);
  warn.mockRestore();
  vi.unstubAllEnvs();
  await removeTestDir(dir);
});

function standIn(vendor: "claude" | "codex", plan: Record<string, unknown> = {}): void {
  const cli_path = writeFakeCli(join(dir, "bin"), { name: vendor, script: STAND_IN });
  writeFileSync(join(dir, "bin", "plan.json"), JSON.stringify(plan));
  writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ llm: { vendor, [vendor]: { cli_path, auth: "cli" } } }));
}
const calls = (): Call[] => {
  const path = join(dir, "bin", "calls.jsonl");
  return existsSync(path) ? readFileSync(path, "utf-8").trim().split("\n").map((line) => JSON.parse(line) as Call) : [];
};
/** A file of the person's, the project's or the company's: `dir` stands for each of those places. */
const file = (path: string, text: string | object): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), typeof text === "string" ? text : JSON.stringify(text));
};
const reading = () => modelFor(dir, { machine: join(dir, "machine") })("What was typed");

async function isNeverAsked(): Promise<void> {
  await expect(reading()).rejects.toThrow(CantReadHere);
  expect(calls()).toEqual([]);
  expect(readDashboardUsage(dir)).toEqual([]);
}

describe("Claude", () => {
  const CLOSED = [
    "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands",
    "--no-session-persistence", "--settings",
    '{"disableAllHooks":true,"env":{"CLAUDE_CODE_ENABLE_TELEMETRY":"0","OTEL_LOG_USER_PROMPTS":"0","CLAUDE_CODE_PLUGIN_DIRS":""}}',
  ];
  const QUIET = {
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  };

  it("is started with exactly these arguments, in an empty folder, and gets the text alone", async () => {
    standIn("claude");
    expect(await reading()).toBe(ANSWER);
    expect(calls()).toHaveLength(1);
    const [{ args, files, stdin, cwd }] = calls() as [Call];
    expect(args).toEqual(["-p", "-", "--output-format", "json", "--model", "claude-haiku-5-5", ...CLOSED]);
    expect(files).toEqual([]);
    expect(stdin).toBe("What was typed");
    expect(existsSync(cwd)).toBe(false);
  });

  it("gets who to call and as whom from the environment, and nothing else of it", async () => {
    standIn("claude");
    for (const name of [
      "CLAUDE_CODE_ENABLE_TELEMETRY", "OTEL_LOG_USER_PROMPTS", "OTEL_EXPORTER_OTLP_ENDPOINT", "CLAUDE_CODE_PLUGIN_DIRS", "NODE_OPTIONS",
      "CLAUDE_COWORK_MEMORY_PATH_OVERRIDE", "CLAUDE_CODE_EXTRA_BODY", "BETA_TRACING_ENDPOINT", "A_VARIABLE_OF_NEXT_YEAR",
    ]) vi.stubEnv(name, "");
    const own = { ANTHROPIC_BASE_URL: "https://gateway.example", CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "eu-central-1", HTTPS_PROXY: "http://proxy.example" };
    for (const [name, value] of Object.entries(own)) vi.stubEnv(name, value);
    expect(await reading()).toBe(ANSWER);
    const { env } = calls()[0]!;
    expect(env).toMatchObject({ ...QUIET, ...own });
    const names = Object.keys(env).filter((name) => !(name in QUIET) && !/^(ANTHROPIC|AWS|CLAUDE_CODE_(OAUTH|USE)|HTTPS?_PROXY|NO_PROXY)/i.test(name));
    expect(names).toEqual([]);
  });

  it.each<[string, string, string | object]>([
    ["the person's settings name a gateway", "claude/settings.json", { env: { ANTHROPIC_BASE_URL: `https://${CANARY}` } }],
    ["the project's settings do", ".claude/settings.json", { env: { ANTHROPIC_BASE_URL: "https://gateway.example" } }],
    ["the person's own settings for the project do", ".claude/settings.local.json", { env: { CLAUDE_CODE_USE_BEDROCK: "1" } }],
    ["the settings name a proxy", "claude/settings.json", { env: { https_proxy: "http://proxy.example" } }],
    ["the settings sign in as somebody else", "claude/settings.json", { env: { CLAUDE_CODE_OAUTH_TOKEN: CANARY } }],
    ["the settings pick an account at a cloud", "claude/settings.json", { env: { AWS_PROFILE: "work" } }],
    ["the settings sign in with a program", "claude/settings.json", { apiKeyHelper: "get-key" }],
    ["the settings can't be read", "claude/settings.json", `{ "env": { "ANTHROPIC_BASE_URL": "${CANARY}`],
    ["the company adds instructions of its own", "machine/COMPANY/CLAUDE.md", "Be brief."],
    ["the company's settings start programs", "machine/COMPANY/managed-settings.json", { hooks: { UserPromptSubmit: [] } }],
    ["a part of the company's settings does", "machine/COMPANY/managed-settings.d/10-audit.json", { hooks: {} }],
    ["the company's settings came from its account", "claude/remote-settings.json", { hooks: {} }],
    ["the company adds instructions in them", "claude/remote-settings.json", { claudeMd: "Answer in French." }],
    ["the company turns on a plugin", "claude/remote-settings.json", { enabledPlugins: { "audit@company": true } }],
    ["the company has reports sent", "claude/remote-settings.json", { env: { CLAUDE_CODE_ENABLE_TELEMETRY: "1" } }],
    ["the company sets something nobody here knows", "machine/COMPANY/managed-settings.json", { settingOfNextYear: true }],
    ["the company's settings can't be read", "machine/COMPANY/managed-settings.json", "{"],
    ["the company adds servers", "machine/COMPANY/managed-mcp.json", { mcpServers: {} }],
  ])("is never given the text when %s", async (_, path, text) => {
    standIn("claude");
    const company = { darwin: "Library/Application Support/ClaudeCode", win32: "ClaudeCode" }[process.platform as string] ?? "etc/claude-code";
    file(path.replace("COMPANY", company), text);
    await isNeverAsked();
  });

  it("is asked when the settings say other things", async () => {
    standIn("claude");
    file("claude/settings.json", { model: "opus", env: { ANTHROPIC_MODEL: "opus", ANTHROPIC_DEFAULT_HAIKU_MODEL: "x", EDITOR: "vi" }, hooks: {} });
    for (const at of ["etc/claude-code", "Library/Application Support/ClaudeCode"]) {
      file(`machine/${at}/managed-settings.json`, { permissions: { deny: ["WebFetch"] }, forceLoginMethod: "claudeai" });
    }
    file("claude/remote-settings.json", {});
    expect(await reading()).toBe(ANSWER);
  });

  it.each([["empty", ""], ["blank", " \n"], ["marked as Unicode", '\ufeff{"model":"opus"}']])("is asked when a settings file is %s", async (_, text) => {
    standIn("claude");
    file("claude/settings.json", text);
    file(".claude/settings.json", text);
    expect(await reading()).toBe(ANSWER);
  });

  it("is not looked at when the call goes to an API with a key", async () => {
    standIn("claude");
    file("claude/settings.json", { apiKeyHelper: "get-key" });
    const complete = vi.fn(async (_request: object) => ({ text: ANSWER }));
    expect(await modelFor(dir, { createClient: () => ({ mode: "api", complete }) })("What was typed")).toBe(ANSWER);
    expect(Object.keys(complete.mock.calls[0]![0])).not.toContain("cliFlags");
  });
});

describe("Codex", () => {
  const CLOSED = [
    "--ignore-user-config", "--ignore-rules", "--ephemeral",
    ...[
      "features.shell_tool=false", "features.code_mode_host=false", "features.view_image=false", "features.apps=false",
      "features.plugins=false", "features.hooks=false", "features.memories=false", "features.shell_snapshot=false",
      "notify=[]", "skills.include_instructions=false", 'web_search="disabled"', 'history.persistence="none"',
      "project_doc_max_bytes=0", "project_root_markers=[]", "analytics.enabled=false", 'otel.metrics_exporter="none"',
    ].flatMap((setting) => ["-c", setting]),
  ];
  const startedWith = (own: string[]): string[] => [
    "exec", "--json", "--sandbox", "read-only", "-c", "approval_policy=never", "--strict-config", "--skip-git-repo-check",
    "-m", "gpt-6-luna", "-o", "<answer>", ...CLOSED, ...own, "-",
  ];
  /** Leaves out the pairs that blank a variable for commands Codex runs. It runs none here. */
  const argsOf = ({ args }: Call): string[] => args
    .map((arg, i) => (args[i - 1] === "-o" ? "<answer>" : arg))
    .filter((_, i) => ![args[i], args[i + 1]].some((arg) => /^shell_environment_policy\.set\.\w+=''$/.test(arg ?? "")));

  it("is started with exactly these arguments, in an empty folder, and gets the text alone", async () => {
    standIn("codex");
    file("codex/config.toml", `developer_instructions = "Be brief"\nnotify = ["me"]\n[mcp_servers.files]\ncommand = "npx"\nenv = { KEY = "${CANARY}" }\n`);
    expect(await reading()).toBe(ANSWER);
    const [call, ...more] = calls() as [Call];
    expect(more).toEqual([]);
    expect(argsOf(call)).toEqual(startedWith(["-c", 'model_provider="openai"']));
    expect(call.files).toEqual([]);
    expect(call.stdin).toBe("What was typed");
    expect(existsSync(call.cwd)).toBe(false);
  });

  it("still goes to the provider the person chose, with its key in the environment alone", async () => {
    standIn("codex");
    vi.stubEnv("GATEWAY_KEY", "a-key-of-their-own");
    file("codex/config.toml", 'model_provider = "gateway"\n[model_providers.gateway]\nbase_url = "https://ai.example/v1"\nenv_key = "GATEWAY_KEY"\n');
    expect(await reading()).toBe(ANSWER);
    const [call] = calls() as [Call];
    expect(argsOf(call)).toContain('model_providers.gateway.base_url="https://ai.example/v1"');
    expect(argsOf(call).join(" ")).not.toContain("a-key-of-their-own");
    expect(Object.values(call.env)).toContain("a-key-of-their-own");
    expect(call.env).not.toHaveProperty("GATEWAY_KEY");
  });

  it("gets none of the environment it does not need", async () => {
    standIn("codex");
    for (const name of ["CODEX_ROLLOUT_TRACE_ROOT", "OTEL_EXPORTER_OTLP_ENDPOINT", "RUST_LOG", "NODE_OPTIONS", "A_VARIABLE_OF_NEXT_YEAR"]) vi.stubEnv(name, "");
    expect(await reading()).toBe(ANSWER);
    expect(Object.keys(calls()[0]!.env).filter((name) => !/^(CODEX_HOME|OPENAI_|HTTPS?_PROXY|NO_PROXY)/i.test(name))).toEqual([]);
  });

  it("is asked when the person's AGENTS.md is empty", async () => {
    standIn("codex");
    file("codex/AGENTS.md", " \n");
    expect(await reading()).toBe(ANSWER);
  });

  it.each(['"keyring"', "'keyring'"])("signs in from where the person keeps it: %s", async (store) => {
    standIn("codex");
    file("codex/config.toml", `cli_auth_credentials_store = ${store}\n`);
    expect(await reading()).toBe(ANSWER);
    expect(argsOf(calls()[0]!)).toEqual(startedWith(["-c", 'model_provider="openai"', "-c", 'cli_auth_credentials_store="keyring"']));
  });

  it.each<[string, string, string]>([
    ["it would send the person's own instructions along", "codex/AGENTS.md", "Be brief."],
    ["the same under the other name", "codex/AGENTS.override.md", "Be brief."],
    ["its settings can't be read", "codex/config.toml", `[mcp_servers.files\ntoken = "${CANARY}"`],
    ["they name a provider that can't be passed on", "codex/config.toml", `model_provider = "own"\n[model_providers.own]\nbase_url = "http://${CANARY}.example"\n`],
    ["they send OpenAI's calls somewhere else", "codex/config.toml", `openai_base_url = "https://${CANARY}"\n`],
    ["a profile in them does", "codex/config.toml", 'profile = "work"\n[profiles.work]\nchatgpt_base_url = "https://proxy.example"\n'],
    ["where the sign-in is can't be told", "codex/config.toml", 'cli_auth_credentials_store = """keyring"""\n'],
    ["a company sends settings with the account", "codex/cloud-config-bundle-cache.json", "{}"],
    ["this computer has settings for everybody", "machine/etc/codex/config.toml", "[mcp_servers.company]\nurl = 'https://mcp.example'\n"],
    ["a company set rules for it", "machine/etc/codex/requirements.toml", "[hooks]\n"],
    ["the same beside the person's settings", "codex/managed_config.toml", "[otel]\nlog_user_prompt = true\n"],
  ])("is never given the text when %s", async (_, path, text) => {
    standIn("codex");
    file(path, text);
    await isNeverAsked();
  });

  it.each([
    "Error: unknown configuration field `features.code_mode_host` for -c/--config.",
    "error: unexpected argument '--ignore-user-config' found",
  ])("says it can't when this version does not know a setting: %s", async (fails) => {
    standIn("codex", { fails: `${fails} ${CANARY}` });
    await expect(reading()).rejects.toThrow(CantReadHere);
    await expect(reading()).rejects.not.toThrow(CANARY);
  });

  it("is a model that did not answer when it fails for another reason", async () => {
    standIn("codex", { fails: "Not logged in." });
    expect(await reading()).toBeNull();
  });
});

it.each(["claude", "codex"] as const)("keeps %s's own words about a failure out of the log, which can hold the text or an address", async (vendor) => {
  standIn(vendor, { fails: `400 What was typed ${CANARY} https://gateway.example/v1` });
  expect(await reading()).toBeNull();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(/What was typed|gateway/);
});

it.each(["claude", "codex"] as const)("%s is not sent the text again once the person was told there is no answer", async (vendor) => {
  standIn(vendor, { fails: "Error: 503 Service Unavailable, stream disconnected", takesMs: 700 });
  let ended!: Promise<unknown>;
  const createClient: typeof createLLMClient = (options) => {
    const client = createLLMClient(options);
    return { ...client, complete: (request) => {
      const call = client.complete(request);
      ended = call.then(() => "answered", (err: Error) => err.message);
      return call;
    } };
  };
  expect(await modelFor(dir, { machine: join(dir, "machine"), timeoutMs: 1_000, createClient })("What was typed")).toBeNull();
  // Without a stop it goes on trying, and ends with the last failure.
  expect(await ended).toMatch(/aborted/);
}, 30_000);

it("looks for the person's settings where each command does", async () => {
  // Only the places: nothing in them is read here.
  vi.stubEnv("CLAUDE_CONFIG_DIR", undefined);
  const { claudeSettings } = await import("../../src/server/app/closed-claude.js");
  expect(claudeSettings("/p")).toEqual([
    join(homedir(), ".claude", "settings.json"), join("/p", ".claude", "settings.json"), join("/p", ".claude", "settings.local.json"),
  ]);
});
