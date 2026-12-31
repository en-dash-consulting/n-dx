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
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFakeCli } from "../../../llm-client/tests/helpers/fake-cli.js";
import { modelFor } from "../../src/server/app/ask-model.js";
import { CantReadHere } from "../../src/server/app/closed-call.js";
import { readDashboardUsage } from "../../src/server/dashboard-usage.js";
import { removeTestDir } from "../helpers/server-route-test-support.js";

interface Call { args: string[]; cwd: string; files: string[]; stdin: string }

const ANSWER = '{"of":"answer","said":"Hello."}';
const SYSTEM = "You read one request about a product and reply with one JSON object. You have no tools.";

/** Writes down each call, then answers as the command would. `servers` maps a name to whether it can be turned off. */
const STAND_IN = `
  import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
  import { dirname, join } from "node:path";
  import { fileURLToPath } from "node:url";
  const here = dirname(fileURLToPath(import.meta.url));
  const args = process.argv.slice(2);
  let stdin = "";
  if (!args.includes("list")) for await (const chunk of process.stdin) stdin += chunk;
  appendFileSync(join(here, "calls.jsonl"), JSON.stringify({ args, cwd: process.cwd(), files: readdirSync("."), stdin }) + "\\n");
  const plan = existsSync(join(here, "plan.json")) ? JSON.parse(readFileSync(join(here, "plan.json"), "utf8")) : {};
  if (args.includes("list")) {
    if (plan.list !== undefined) { process.stdout.write(plan.list); process.exit(0); }
    const isOff = (name) => args.includes("mcp_servers." + name + ".enabled=false");
    const servers = Object.entries(plan.servers ?? {}).map(([name, canBeOff]) => ({ name, enabled: !(canBeOff && isOff(name)) }));
    process.stdout.write(JSON.stringify(servers));
  } else if (plan.fails) {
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
let home: string;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-read-call-"));
  home = join(dir, "codex-home");
  mkdirSync(home);
  mkdirSync(join(dir, "bin"));
  vi.stubEnv("CODEX_HOME", home);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  warn.mockRestore();
  vi.unstubAllEnvs();
  await removeTestDir(dir);
});

function standIn(vendor: "claude" | "codex", plan: Record<string, unknown> = {}): void {
  const cli_path = writeFakeCli(join(dir, "bin"), { name: vendor, script: STAND_IN });
  writeFileSync(join(dir, "bin", "plan.json"), JSON.stringify(plan));
  writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ llm: { vendor, [vendor]: { cli_path } } }));
}
const calls = (): Call[] => {
  const path = join(dir, "bin", "calls.jsonl");
  return existsSync(path) ? readFileSync(path, "utf-8").trim().split("\n").map((line) => JSON.parse(line) as Call) : [];
};
const settings = (text: string): void => writeFileSync(join(home, "config.toml"), text);
const own = (name: string): void => writeFileSync(join(home, name), "Be brief.");
const reading = () => modelFor(dir)("What was typed");

describe("Claude", () => {
  it("is started with exactly these arguments, in an empty folder, and gets the text alone", async () => {
    standIn("claude");
    expect(await reading()).toBe(ANSWER);
    expect(calls()).toHaveLength(1);
    const [{ args, files, stdin, cwd }] = calls() as [Call];
    expect(args).toEqual([
      "-p", "-", "--output-format", "json", "--model", "claude-haiku-5-5",
      "--system-prompt", SYSTEM, "--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands",
      "--no-session-persistence",
    ]);
    expect(files).toEqual([]);
    expect(stdin).toBe("What was typed");
    expect(existsSync(cwd)).toBe(false);
  });
});

describe("Codex", () => {
  const OFF = [
    "-c", "features.shell_tool=false", "-c", "features.code_mode_host=false", "-c", "features.view_image=false",
    "-c", "features.apps=false", "-c", "features.plugins=false", "-c", "features.hooks=false", "-c", "notify=[]",
    "-c", "skills.include_instructions=false", "-c", 'web_search="disabled"',
  ];
  const SERVERS_OFF = ["-c", "mcp_servers.files.enabled=false", "-c", "mcp_servers.web-search.enabled=false"];
  const TWO_SERVERS = '[mcp_servers.files]\ncommand = "npx"\n[mcp_servers.web-search]\nurl = "https://mcp.example"\n';

  /** Leaves out the pairs that blank a variable for commands Codex runs. It runs none here. */
  const withoutHidden = (args: string[]): string[] =>
    args.filter((_, i) => ![args[i], args[i + 1]].some((arg) => /^shell_environment_policy\.set\.\w+=''$/.test(arg ?? "")));

  it("is asked whether every server is off, then started with exactly these arguments in the same empty folder", async () => {
    standIn("codex", { servers: { files: true, "web-search": true } });
    settings(TWO_SERVERS);
    expect(await reading()).toBe(ANSWER);

    const [list, exec, ...more] = calls();
    expect(more).toEqual([]);
    expect(list!.args).toEqual([...OFF, ...SERVERS_OFF, "mcp", "list", "--json"]);
    const { args } = exec!;
    expect(withoutHidden(args.map((arg, i) => (args[i - 1] === "-o" ? "<answer>" : arg)))).toEqual([
      "exec", "--json", "--sandbox", "read-only", "-c", "approval_policy=never", "--strict-config", "--skip-git-repo-check", "-m", "gpt-6-luna", "-o", "<answer>", ...OFF, ...SERVERS_OFF, "-",
    ]);
    expect(exec!.files).toEqual([]);
    expect(exec!.cwd).toBe(list!.cwd);
    expect(exec!.stdin).toBe("What was typed");
    expect(existsSync(exec!.cwd)).toBe(false);
  });

  it.each<[string, () => void]>([
    ["a server stays on", () => { standIn("codex", { servers: { files: false } }); settings(TWO_SERVERS); }],
    ["a server comes from somewhere other than the person's settings", () => standIn("codex", { servers: { company: true } })],
    ["it can't say which servers it has", () => standIn("codex", { list: "no such command" })],
    ["a server's name can't be given to it", () => { standIn("codex"); settings('[mcp_servers."my files"]\ncommand = "npx"\n'); }],
    ["its settings can't be read", () => { standIn("codex"); settings("[mcp_servers.files\n"); }],
    ["it would send the person's own instructions along", () => { standIn("codex"); own("AGENTS.md"); }],
    ["the same under the other name", () => { standIn("codex"); own("AGENTS.override.md"); }],
  ])("is never given the text when %s", async (_, arrange) => {
    arrange();
    await expect(reading()).rejects.toThrow(CantReadHere);
    expect(calls().filter((c) => c.args.includes("exec"))).toEqual([]);
    expect(readDashboardUsage(dir)).toEqual([]);
  });

  it("says it can't when this version does not know one of the settings", async () => {
    standIn("codex", { fails: "Error: unknown configuration field `features.code_mode_host` for -c/--config." });
    await expect(reading()).rejects.toThrow(CantReadHere);
  });

  it("is a model that did not answer when it fails for another reason", async () => {
    standIn("codex", { fails: "Not logged in." });
    expect(await reading()).toBeNull();
  });
});
