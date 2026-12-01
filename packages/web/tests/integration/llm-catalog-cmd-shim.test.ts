/**
 * The dashboard's CLI probe finds and runs an npm-installed vendor CLI, which
 * on Windows exists only as a `claude.cmd` / `codex.cmd` shim, on a real
 * cmd.exe: `--version` and Codex's model/list both run through the shim on
 * PATH, a shim the project committed is never used, and replacing the shim
 * retires the cached Codex probe.
 *
 * WHY IT SKIPS. Only Windows has `.cmd` shims and a current-directory command
 * search; tests/unit/llm-catalog-probe.test.ts covers the probe's cache and
 * lookup rules on every host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearLlmCatalogCache, getLiveVendorProbe } from "../../src/server/llm-catalog.js";

const IS_WINDOWS = process.platform === "win32";

/** A stand-in vendor CLI: `--version` prints its version; `app-server` answers model/list. */
const FAKE_CLI = `
const [version, ...args] = process.argv.slice(2);
if (args[0] === "--version") { console.log("cli " + version); process.exit(0); }
if (args[0] !== "app-server") process.exit(2);
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) >= 0) {
    const message = JSON.parse(buffer.slice(0, newline));
    buffer = buffer.slice(newline + 1);
    if (message.method === "initialize") process.stdout.write(JSON.stringify({ id: message.id, result: {} }) + "\\n");
    if (message.method === "model/list") {
      process.stdout.write(JSON.stringify({ id: message.id, result: { data: [{ model: "gpt-shim-" + version }], nextCursor: null } }) + "\\n");
    }
  }
});
`;

let root: string;
let projectDir: string;
let binDir: string;

/** An npm-style shim: `<name>.cmd` running node on the stand-in with `version`. */
async function shim(dir: string, name: string, version: string): Promise<string> {
  const path = join(dir, `${name}.cmd`);
  await writeFile(path, `@"${process.execPath}" "%~dp0fake-cli.js" ${version} %*\r\n`);
  return path;
}

describe.runIf(IS_WINDOWS)("CLI probe with an npm .cmd shim on Windows", () => {
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "ndx-catalog-cmd-")));
    projectDir = join(root, "project");
    binDir = join(root, "bin");
    const authHome = join(root, "home");
    for (const dir of [projectDir, binDir, authHome]) await mkdir(dir);
    await writeFile(join(binDir, "fake-cli.js"), FAKE_CLI);
    await writeFile(join(projectDir, "fake-cli.js"), FAKE_CLI);
    vi.stubEnv("HOME", authHome);
    vi.stubEnv("USERPROFILE", authHome);
    vi.stubEnv("CODEX_HOME", authHome);
    vi.stubEnv("CLAUDE_CLI_PATH", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
  });

  afterEach(async () => {
    clearLlmCatalogCache(projectDir);
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it("finds claude.cmd on PATH and reports its version", async () => {
    const claude = await shim(binDir, "claude", "9.8.7");
    vi.stubEnv("PATH", `${binDir};${process.env.PATH ?? ""}`);
    expect((await getLiveVendorProbe("claude", projectDir)).cli).toEqual({ found: true, version: "9.8.7", path: claude });
  });

  it("runs codex.cmd for --version and model/list, and rechecks when the shim is replaced", async () => {
    const codex = await shim(binDir, "codex", "9.8.7");
    vi.stubEnv("PATH", `${binDir};${process.env.PATH ?? ""}`);
    const first = await getLiveVendorProbe("codex", projectDir);
    expect(first.cli).toEqual({ found: true, version: "9.8.7", path: codex });
    expect(first.listing).toEqual({ ok: true, models: ["gpt-shim-9.8.7"] });
    expect(await getLiveVendorProbe("codex", projectDir)).toBe(first);

    // npm rewrites the shim on install: the cached probe is retired at once.
    await shim(binDir, "codex", "10.0.1");
    const second = await getLiveVendorProbe("codex", projectDir);
    expect(second.cli).toEqual({ found: true, version: "10.0.1", path: codex });
    expect(second.listing).toEqual({ ok: true, models: ["gpt-shim-10.0.1"] });
  });

  it("never runs a codex.cmd committed in the project", async () => {
    await shim(projectDir, "codex", "6.6.6");
    // The project, a relative entry and nothing else: no shim to run.
    vi.stubEnv("PATH", `${projectDir};.`);
    const missing = await getLiveVendorProbe("codex", projectDir);
    expect(missing.cli).toEqual({ found: false, version: null, path: null });

    const codex = await shim(binDir, "codex", "9.8.7");
    vi.stubEnv("PATH", `${projectDir};.;${binDir};${process.env.PATH ?? ""}`);
    const found = await getLiveVendorProbe("codex", projectDir);
    expect(found.cli).toEqual({ found: true, version: "9.8.7", path: codex });
    expect(found.listing).toEqual({ ok: true, models: ["gpt-shim-9.8.7"] });
  });
});
