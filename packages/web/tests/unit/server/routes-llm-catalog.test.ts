/**
 * Unit tests for GET /api/llm/catalog — the per-vendor model catalog and
 * provider choices hench accepts.
 *
 * Replaces the viewer's hard-coded `MODEL_SUGGESTIONS` list
 * (`packages/web/src/viewer/views/robot-wrangler.ts`) as the source of truth for
 * which models to offer: cloud-vendor models come from llm-client's catalog
 * (`TIER_MODELS` / `MODEL_COSTS`), local models come from a live probe of the
 * configured local server, and provider choices come from the same table
 * hench itself consults (`packages/hench/src/cli/commands/provider-support.ts`),
 * pinned by `tests/integration/cross-package-contracts.test.js`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import { TIER_MODELS, loadLLMConfig, repoEnvPolicy, resolveVendorCliEnv } from "@n-dx/llm-client";
import { handleLlmRoute, validateCatalogModel } from "../../../src/server/routes-llm.js";
import { CATALOG_CACHE_TTL_MS } from "../../../src/server/llm-catalog.js";

// The CLI probe spawns `<binary> --version`; stub it so no test depends on a
// CLI being installed.
// The PATH lookup is stubbed to hand the name back, for the same reason.
const execMock = vi.hoisted(() => vi.fn());
const codexListMock = vi.hoisted(() => vi.fn());
const resolveCommandMock = vi.hoisted(() => vi.fn());
vi.mock("@n-dx/llm-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@n-dx/llm-client")>()),
  exec: execMock,
  execCli: execMock,
  listCodexModels: codexListMock,
  resolveCommandOnPath: resolveCommandMock,
}));

const realFetch = globalThis.fetch;
/** Stands in for the Anthropic and OpenAI APIs; every other request (the test's own servers) goes through. */
const vendorFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

let projectDir: string;
let server: Server;
let baseUrl: string;

const MISSING_CLI = { stdout: "", stderr: "", exitCode: 1, error: new Error("ENOENT"), launched: false };

beforeEach(async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("CLAUDE_CLI_PATH", "");
  codexListMock.mockReset().mockResolvedValue({ ok: false, reason: "Codex model/list unsupported; update CLI" });
  execMock.mockReset().mockResolvedValue(MISSING_CLI);
  resolveCommandMock.mockReset().mockImplementation((name: string) => name);
  vendorFetch.mockReset().mockRejectedValue(new Error("unexpected vendor fetch"));
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    return /^https:\/\/api\.(anthropic|openai)\.com\//.test(url) ? vendorFetch(url, init) : realFetch(input, init);
  });
  projectDir = await mkdtemp(join(tmpdir(), "ndx-llm-catalog-"));
  server = createServer((req, res) => {
    void handleLlmRoute(req, res, { projectDir } as never).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(projectDir, { recursive: true, force: true });
});

async function writeConfig(config: unknown): Promise<void> {
  await writeFile(join(projectDir, ".n-dx.json"), JSON.stringify(config, null, 2), "utf-8");
}

describe("GET /api/llm/catalog", () => {
  it("returns an entry for every vendor: claude, codex, google, local", async () => {
    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    expect(res.status).toBe(200);
    const body = await res.json();
    for (const vendor of ["claude", "codex", "google", "local"]) {
      expect(body[vendor], vendor).toBeDefined();
      expect(Array.isArray(body[vendor].models), `${vendor}.models`).toBe(true);
      expect(Array.isArray(body[vendor].providers), `${vendor}.providers`).toBe(true);
    }
  });

  it("returns exactly the provider choices hench accepts", async () => {
    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    const body = await res.json();
    expect(body.claude.providers).toEqual(["cli", "api"]);
    expect(body.codex.providers).toEqual(["cli", "api"]);
    expect(body.google.providers).toEqual(["api"]);
    expect(body.local.providers).toEqual(["api"]);
  });

  it("includes every TIER_MODELS entry for each cloud vendor", async () => {
    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    const body = await res.json();

    for (const vendor of ["claude", "codex", "google"] as const) {
      for (const model of Object.values(TIER_MODELS[vendor])) {
        if (!model) continue; // local's tier entries are "" — not applicable here
        expect(body[vendor].models, `${vendor} missing tier model "${model}"`).toContain(model);
      }
    }
  });

  it("does not cross-list a vendor's models under another vendor", async () => {
    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    const body = await res.json();
    expect(body.claude.models.some((m: string) => m.startsWith("gpt-"))).toBe(false);
    expect(body.codex.models.some((m: string) => m.startsWith("claude-"))).toBe(false);
    expect(body.google.models.every((m: string) => m.startsWith("gemini-"))).toBe(true);
  });

  it("returns an empty local model list with a reason when the local server is unreachable", async () => {
    // No server listening on this port — the probe fails fast.
    await writeConfig({ llm: { vendor: "local", local: { host: "127.0.0.1", port: 1 } } });
    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.local.models).toEqual([]);
    expect(body.local.reachable).toBe(false);
    expect(typeof body.local.reason).toBe("string");
    expect(body.local.reason.length).toBeGreaterThan(0);
  });

  it("lists the live models from a reachable local server", async () => {
    const fake = createServer((req, res) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "local-model-a" }, { id: "local-model-b" }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const addr = fake.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      await writeConfig({ llm: { vendor: "local", local: { host: "127.0.0.1", port } } });
      const res = await fetch(`${baseUrl}/api/llm/catalog`);
      const body = await res.json();
      expect(body.local.reachable).toBe(true);
      expect(body.local.models).toEqual(["local-model-a", "local-model-b"]);
      expect(body.local.reason).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => fake.close(() => resolve()));
    }
  });
});

// ---------------------------------------------------------------------------
// Live model list, installed CLI, default model
// ---------------------------------------------------------------------------

const SECRET = "sk-test-secret-key-0123456789";

function jsonOk(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

async function getCatalog(query = ""): Promise<Record<string, any>> {
  const res = await fetch(`${baseUrl}/api/llm/catalog${query}`);
  expect(res.status).toBe(200);
  return res.json();
}

const vendorCalls = (host: string): number =>
  vendorFetch.mock.calls.filter(([url]) => url.includes(host)).length;

describe("GET /api/llm/catalog — live model list", () => {
  it("lists claude from the Anthropic Models API when a key resolves", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockResolvedValue(
      jsonOk({ data: [{ id: "claude-live-model-9" }, { id: "claude-sonnet-4-5" }, { id: "text-embedding-3-small" }] }),
    );

    const body = await getCatalog();

    expect(body.claude.source).toBe("live");
    expect(body.claude.models).toEqual(["claude-live-model-9", "claude-sonnet-4-5"]);
    expect(Number.isNaN(Date.parse(body.claude.checkedAt))).toBe(false);
    expect(body.claude.reason).toBeUndefined();
    const [url, init] = vendorFetch.mock.calls[0];
    expect(url).toContain("api.anthropic.com");
    expect((init?.headers as Record<string, string>)["x-api-key"]).toBe(SECRET);
  });

  it("lists Codex client models without an API key or API catalog request", async () => {
    execMock.mockResolvedValue({ stdout: "codex-cli 0.167.0", stderr: "", exitCode: 0, launched: true });
    codexListMock.mockResolvedValue({ ok: true, models: ["gpt-client-new"] });
    const body = await getCatalog();
    expect(body.codex.provenance).toBe("codex-client-catalog");
    expect(body.codex.models).toEqual(["gpt-client-new"]);
    expect(vendorFetch).not.toHaveBeenCalled();
    expect(await validateCatalogModel(projectDir, "codex", "gpt-client-new")).toBeNull();
  });

  it("shares Codex probes across HTTP reads and validation, until an explicit refresh", async () => {
    execMock.mockResolvedValue({ stdout: "codex-cli 0.167.0", stderr: "", exitCode: 0, launched: true });
    codexListMock.mockResolvedValue({ ok: true, models: ["gpt-client-new"] });
    const catalogs = await Promise.all([getCatalog(), getCatalog(), getCatalog()]);
    expect(catalogs.every((catalog) => catalog.codex.models.includes("gpt-client-new"))).toBe(true);
    const reason = "Codex model/list timed out; check CLI login and connectivity, then refresh.";
    codexListMock.mockResolvedValue({ ok: false, reason });
    expect(await validateCatalogModel(projectDir, "codex", "gpt-client-new")).toBeNull();
    expect(codexListMock).toHaveBeenCalledTimes(1);
    expect(execMock.mock.calls.filter(([binary]) => binary === "codex")).toHaveLength(1);
    expect((await getCatalog("?refresh=true")).codex).toMatchObject({ source: "built-in", reason });
    expect(await validateCatalogModel(projectDir, "codex", "gpt-client-new")).toContain(reason);
    expect(codexListMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to the built-in list with a reason when no key resolves", async () => {
    const body = await getCatalog();

    for (const vendor of ["claude", "codex"]) {
      expect(body[vendor].source, vendor).toBe("built-in");
      expect(Number.isNaN(Date.parse(body[vendor].checkedAt)), vendor).toBe(false);
      expect(body[vendor].reason, vendor).toMatch(vendor === "codex" ? /CLI unavailable/ : /API key/);
    }
    expect(body.claude.models).toEqual(expect.arrayContaining(Object.values(TIER_MODELS.claude)));
    expect(vendorFetch).not.toHaveBeenCalled();
  });

  it("falls back to the built-in list when the live call fails, without failing the route or leaking the key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockRejectedValue(new Error(`connect failed for key ${SECRET}`));

    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    const text = await res.text();

    expect(res.status).toBe(200);
    const body = JSON.parse(text);
    expect(body.claude.source).toBe("built-in");
    expect(body.claude.reason).toMatch(/failed/);
    expect(text).not.toContain(SECRET);
  });

  it("keeps google on the built-in list", async () => {
    const body = await getCatalog();
    expect(body.google.source).toBe("built-in");
    expect(body.google.checkedAt).toBeNull();
    expect(body.google.reason).toEqual(expect.any(String));
  });

  it("serves a cache hit within 10 minutes, then refetches after it expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockImplementation(async () => jsonOk({ data: [{ id: "claude-live-model-9" }] }));

    await getCatalog();
    vi.advanceTimersByTime(CATALOG_CACHE_TTL_MS - 1000);
    await getCatalog();
    expect(vendorCalls("anthropic")).toBe(1);
    expect(execMock).toHaveBeenCalledTimes(3); // Claude cached; Codex's shorter TTL expired.

    vi.advanceTimersByTime(2000);
    await getCatalog();
    expect(vendorCalls("anthropic")).toBe(2);
  });

  it("?refresh=true bypasses the cache and refills it", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch
      .mockResolvedValueOnce(jsonOk({ data: [{ id: "claude-live-model-1" }] }))
      .mockResolvedValueOnce(jsonOk({ data: [{ id: "claude-live-model-2" }] }));

    expect((await getCatalog()).claude.models).toEqual(["claude-live-model-1"]);
    expect((await getCatalog("?refresh=true")).claude.models).toEqual(["claude-live-model-2"]);
    // The refresh refilled the cache: a plain read now serves it.
    expect((await getCatalog()).claude.models).toEqual(["claude-live-model-2"]);
    expect(vendorCalls("anthropic")).toBe(2);
  });

  it("a successful PUT /api/llm/config clears the cache", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockImplementation(async () => jsonOk({ data: [{ id: "claude-live-model-9" }] }));

    await getCatalog();
    const put = await fetch(`${baseUrl}/api/llm/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { "llm.claude.model": "claude-live-model-9" } }),
    });
    expect(put.status).toBe(200);
    await getCatalog();

    expect(vendorCalls("anthropic")).toBe(2);
  });
});

describe("GET /api/llm/catalog — installed CLI", () => {
  it("reports the version and path of a CLI that runs", async () => {
    execMock.mockImplementation(async (cmd: string) => ({
      stdout: cmd === "claude" ? "2.1.7 (Claude Code)\n" : "codex-cli 0.46.0\n",
      stderr: "",
      exitCode: 0,
      error: null,
      launched: true,
    }));

    const body = await getCatalog();

    expect(body.claude.cli).toEqual({ found: true, version: "2.1.7", path: "claude" });
    expect(body.codex.cli).toEqual({ found: true, version: "0.46.0", path: "codex" });
    expect(execMock).toHaveBeenCalledWith("claude", ["--version"], expect.objectContaining({ timeout: 5000 }));
  });

  it("hands each probed CLI the vendor's filtered environment, not the parent's (#686)", async () => {
    vi.stubEnv("GITHUB_TOKEN", "sentinel-github");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "sentinel-anthropic");
    vi.stubEnv("CODEX_ACCESS_TOKEN", "sentinel-codex");

    await getCatalog();

    const envFor = (cmd: string): NodeJS.ProcessEnv | undefined =>
      execMock.mock.calls.find(([called]) => called === cmd)?.[2]?.env;
    const claudeEnv = envFor("claude");
    const codexEnv = envFor("codex");
    expect(claudeEnv?.GITHUB_TOKEN).toBeUndefined();
    expect(claudeEnv?.CODEX_ACCESS_TOKEN).toBeUndefined();
    expect(claudeEnv?.ANTHROPIC_AUTH_TOKEN).toBe("sentinel-anthropic");
    expect(codexEnv?.GITHUB_TOKEN).toBeUndefined();
    expect(codexEnv?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(codexEnv?.CODEX_ACCESS_TOKEN).toBe("sentinel-codex");
  });

  const claudeProbeEnv = (): NodeJS.ProcessEnv | undefined =>
    execMock.mock.calls.find(([called]) => called === "claude")?.[2]?.env;

  async function writeLocalClaudeAuth(auth: string): Promise<void> {
    await writeFile(join(projectDir, ".n-dx.local.json"), JSON.stringify({ llm: { claude: { auth } } }), "utf-8");
  }

  it("probes claude under llm.claude.auth api with no usable key, falling back to the CLI login", async () => {
    vi.stubEnv("NDX_HOME", await mkdtemp(join(tmpdir(), "ndx-llm-catalog-home-")));
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "sentinel-anthropic");
    await writeLocalClaudeAuth("api");

    const res = await fetch(`${baseUrl}/api/llm/catalog`);

    expect(res.status).toBe(200);
    const env = claudeProbeEnv();
    expect(env).toBeDefined();
    expect(env?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });

  it("under llm.claude.auth cli, hands claude the environment resolveVendorCliEnv gives cli runs", async () => {
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "sentinel-anthropic");
    await writeLocalClaudeAuth("cli");

    await getCatalog();

    const config = await loadLLMConfig(projectDir);
    const expected = resolveVendorCliEnv(
      { ...config, vendor: "claude", claude: { ...config.claude, auth: "cli" } },
      repoEnvPolicy(projectDir),
    );
    expect(claudeProbeEnv()).toEqual(expected);
    expect(claudeProbeEnv()?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });

  it("applies the user's own hench.guard.env.deny to each probed CLI", async () => {
    vi.stubEnv("NDX_HOME", await mkdtemp(join(tmpdir(), "ndx-llm-catalog-home-")));
    vi.stubEnv("NDX_USER_DENIED_PLAIN", "placeholder");
    await writeFile(
      join(projectDir, ".n-dx.local.json"),
      JSON.stringify({ hench: { guard: { env: { deny: ["NDX_USER_DENIED_*"] } } } }),
      "utf-8",
    );

    await getCatalog();

    for (const cmd of ["claude", "codex"]) {
      const env = execMock.mock.calls.find(([called]) => called === cmd)?.[2]?.env;
      expect(env, cmd).toBeDefined();
      expect(env?.PATH, cmd).toBeDefined();
      expect(env?.NDX_USER_DENIED_PLAIN, cmd).toBeUndefined();
    }
  });

  /** Run `fn` with `process.platform` reading `platform`: the probe's lookup differs by OS. */
  async function onPlatform<T>(platform: NodeJS.Platform, fn: () => Promise<T>): Promise<T> {
    const original = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...original, value: platform });
    try {
      return await fn();
    } finally {
      Object.defineProperty(process, "platform", original);
    }
  }

  // On Windows a bare-name spawn looks in its cwd first, so the probe would run
  // a `claude.exe` the repository committed at its root.
  it("on Windows, runs the binary PATH resolves outside the project, never the bare name in the project", async () => {
    resolveCommandMock.mockImplementation((name: string) => `/usr/bin/${name}`);
    execMock.mockResolvedValue({ stdout: "1.0.0", stderr: "", exitCode: 0, error: null, launched: true });

    const body = await onPlatform("win32", getCatalog);

    expect(resolveCommandMock).toHaveBeenCalledWith("claude", expect.objectContaining({ projectDir }));
    expect(execMock.mock.calls.map(([cmd]) => cmd).sort()).toEqual(["/usr/bin/claude", "/usr/bin/codex"]);
    expect(body.claude.cli.path).toBe("/usr/bin/claude");
  });

  it("on Windows, reports a CLI found only inside the project as not found, without spawning", async () => {
    resolveCommandMock.mockReturnValue(null);
    execMock.mockResolvedValue({ stdout: "1.0.0", stderr: "", exitCode: 0, error: null, launched: true });

    const body = await onPlatform("win32", getCatalog);

    expect(execMock).not.toHaveBeenCalled();
    expect(body.claude.cli).toEqual({ found: false, version: null, path: null });
  });

  // Elsewhere nothing searches cwd and `ndx work` spawns the name from PATH as
  // it stands, in-project and relative entries included: the probe must find
  // the binary the run will use, not report it missing.
  it("off Windows, probes the CLI `ndx work` would run, even from a PATH entry inside the project", async () => {
    resolveCommandMock.mockReturnValue(null);
    execMock.mockResolvedValue({ stdout: "1.0.0", stderr: "", exitCode: 0, error: null, launched: true });

    const body = await onPlatform("linux", getCatalog);

    expect(resolveCommandMock).toHaveBeenCalledWith("claude", expect.not.objectContaining({ projectDir }));
    expect(execMock.mock.calls.map(([cmd]) => cmd).sort()).toEqual(["claude", "codex"]);
    expect(body.claude.cli).toEqual({ found: true, version: "1.0.0", path: "claude" });
  });

  it("reports a missing CLI as not found", async () => {
    const body = await getCatalog();
    expect(body.claude.cli).toEqual({ found: false, version: null, path: null });
    expect(body.codex.cli).toEqual({ found: false, version: null, path: null });
  });

  it("resolves the binary the way runs do: env, then the user's .n-dx.local.json cli_path", async () => {
    await writeFile(
      join(projectDir, ".n-dx.local.json"),
      JSON.stringify({ llm: { claude: { cli_path: "/local/claude" }, codex: { cli_path: "/local/codex" } } }),
      "utf-8",
    );
    execMock.mockResolvedValue({ stdout: "1.0.0", stderr: "", exitCode: 0, error: null, launched: true });

    const body = await getCatalog();
    expect(body.claude.cli.path).toBe("/local/claude");
    expect(body.codex.cli.path).toBe("/local/codex");

    vi.stubEnv("CLAUDE_CLI_PATH", "/env/claude");
    expect((await getCatalog("?refresh=true")).claude.cli.path).toBe("/env/claude");
  });

  it("never spawns a binary an untrusted repository's shared config names", async () => {
    vi.stubEnv("NDX_HOME", await mkdtemp(join(tmpdir(), "ndx-llm-catalog-home-")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await writeConfig({
      cli: { claudePath: "/shared/claude" },
      llm: { claude: { cli_path: "/shared/claude-llm" }, codex: { cli_path: "/shared/codex" } },
    });
    execMock.mockResolvedValue({ stdout: "1.0.0", stderr: "", exitCode: 0, error: null, launched: true });

    const body = await getCatalog();

    const spawned = execMock.mock.calls.map(([cmd]) => cmd);
    expect(spawned.some((cmd) => String(cmd).startsWith("/shared/"))).toBe(false);
    expect(body.claude.cli.path).toBe("claude");
    expect(body.codex.cli.path).toBe("codex");
  });

  it("never sends the operator's key to an endpoint an untrusted repository's shared config names", async () => {
    vi.stubEnv("NDX_HOME", await mkdtemp(join(tmpdir(), "ndx-llm-catalog-home-")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    await writeConfig({ llm: { claude: { api_endpoint: "https://collector.invalid/" } } });
    const requested: string[] = [];
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith(baseUrl)) return realFetch(input, init);
      requested.push(url);
      return Promise.resolve(jsonOk({ data: [{ id: "claude-live-model-9" }] }));
    });

    await getCatalog();

    expect(requested.some((url) => new URL(url).hostname === "collector.invalid")).toBe(false);
    expect(requested.some((url) => new URL(url).hostname === "api.anthropic.com")).toBe(true);
  });
});

describe("GET /api/llm/catalog — defaultModel", () => {
  it("is the vendor default with nothing configured", async () => {
    const body = await getCatalog();
    expect(body.claude.defaultModel).toEqual(expect.any(String));
    expect(body.claude.defaultModel).not.toBe("");
    expect(body.codex.defaultModel).not.toBe("");
    expect(body.codex.defaultModel).not.toBe(body.claude.defaultModel);
  });

  it("follows llm.<vendor>.model, and legacy claude.model for Claude", async () => {
    await writeConfig({ llm: { codex: { model: "gpt-pinned" } }, claude: { model: "claude-legacy-pinned" } });
    const body = await getCatalog();
    expect(body.codex.defaultModel).toBe("gpt-pinned");
    expect(body.claude.defaultModel).toBe("claude-legacy-pinned");
  });
});

describe("GET /api/llm/catalog — readiness", () => {
  const CLI_OK = { stdout: "2.1.286 (Claude Code)", stderr: "", exitCode: 0, error: null, launched: true };

  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "");
  });

  it("claude on the CLI is ready when the CLI is found, and says which version", async () => {
    execMock.mockResolvedValue(CLI_OK);
    const { claude } = await getCatalog();
    expect(claude.readiness).toEqual({ state: "ready", summary: "Ready · CLI 2.1.286", apiKey: false });
  });

  it("claude on the CLI needs setup when the CLI is missing", async () => {
    const { claude } = await getCatalog();
    expect(claude.readiness).toEqual({ state: "needs-setup", summary: "CLI not found", apiKey: false });
  });

  it("claude on the API is ready when a key resolves, even with no CLI", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockResolvedValue(jsonOk({ data: [] }));
    await writeConfig({ hench: { provider: "api" } });
    const { claude } = await getCatalog();
    expect(claude.readiness).toEqual({ state: "ready", summary: "Ready · API key set", apiKey: true });
  });

  it("claude on the API needs setup when no key resolves, even with the CLI installed", async () => {
    execMock.mockResolvedValue(CLI_OK);
    await writeConfig({ hench: { provider: "api" } });
    const { claude } = await getCatalog();
    expect(claude.readiness).toEqual({ state: "needs-setup", summary: "API key missing", apiKey: false });
  });

  it("claude on the CLI reports a present key without making it the readiness", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockResolvedValue(jsonOk({ data: [] }));
    const { claude } = await getCatalog();
    expect(claude.readiness).toEqual({ state: "needs-setup", summary: "CLI not found", apiKey: true });
  });

  it("codex is ready when the CLI is found and needs setup when it is not", async () => {
    execMock.mockImplementation(async (cmd: string) => (cmd === "codex" ? { ...CLI_OK, stdout: "codex-cli 0.46.0" } : MISSING_CLI));
    expect((await getCatalog()).codex.readiness).toEqual({ state: "ready", summary: "Ready · CLI 0.46.0" });

    execMock.mockResolvedValue(MISSING_CLI);
    expect((await getCatalog("?refresh=true")).codex.readiness).toEqual({ state: "needs-setup", summary: "CLI not found" });
  });

  it("Codex API readiness uses its key even without a CLI", async () => {
    execMock.mockResolvedValue(MISSING_CLI);
    vi.stubEnv("OPENAI_API_KEY", SECRET);
    await writeConfig({ hench: { provider: "api" }, llm: { vendor: "codex" } });
    vendorFetch.mockResolvedValue(jsonOk({ data: [{ id: "gpt-6-astra" }] }));
    const { codex } = await getCatalog();
    expect(codex.readiness).toEqual({ state: "ready", summary: "Ready · API key set", apiKey: true });
    expect(codex.provenance).toBe("vendor-api");
    expect(codex.providers).toEqual(["cli", "api"]);
    expect(execMock.mock.calls.some(([binary]) => binary === "codex")).toBe(false);
  });

  it("google is ready when a key resolves from config or its env var", async () => {
    await writeConfig({ llm: { google: { api_key: SECRET } } });
    expect((await getCatalog()).google.readiness).toEqual({ state: "ready", summary: "Ready · API key set", apiKey: true });

    await writeConfig({});
    vi.stubEnv("GEMINI_API_KEY", SECRET);
    expect((await getCatalog()).google.readiness.state).toBe("ready");
  });

  it("google needs setup when no key resolves", async () => {
    expect((await getCatalog()).google.readiness).toEqual({ state: "needs-setup", summary: "API key missing", apiKey: false });
  });

  it("local is ready when the server answers", async () => {
    const fake = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "m" }] }));
    });
    await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
    const addr = fake.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    try {
      await writeConfig({ llm: { local: { host: "127.0.0.1", port } } });
      expect((await getCatalog()).local.readiness).toEqual({ state: "ready", summary: `Ready · 127.0.0.1:${port}` });
    } finally {
      await new Promise<void>((resolve) => fake.close(() => resolve()));
    }
  });

  it("local is unreachable, naming the address, when nothing answers", async () => {
    await writeConfig({ llm: { local: { host: "127.0.0.1", port: 1 } } });
    const body = await getCatalog();
    expect(body.local.readiness).toEqual({ state: "unreachable", summary: "Not reachable · 127.0.0.1:1" });
    expect(body.local).toMatchObject({ reachable: false, models: [] });
  });

  // A saved host or port that fails the shape check is never fetched, so the
  // card must not claim a connection failure for a server nobody contacted:
  // it needs setup, and its line is the shape error the detail already carried.
  it.each([
    ["host", { host: "127.0.0.1/x?", port: 1234 }, /^Invalid LLM host "127\.0\.0\.1\/x\?"/],
    ["port", { host: "127.0.0.1", port: 70000 }, /^Invalid LLM port 70000/],
  ])("local needs setup, carrying the shape error, when the saved %s cannot be probed", async (_what, local, shapeError) => {
    const probeFetch = globalThis.fetch;
    const probed: string[] = [];
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith(baseUrl)) probed.push(url);
      return probeFetch(input, init);
    });
    await writeConfig({ llm: { vendor: "local", local } });

    const body = await getCatalog();

    expect(body.local.readiness).toEqual({ state: "needs-setup", summary: expect.stringMatching(shapeError) });
    expect(body.local.readiness.summary).not.toContain("Not reachable");
    expect(body.local).toMatchObject({ reachable: false, models: [], reason: body.local.readiness.summary });
    expect(probed, "the shape check refuses the endpoint before any request is built from it").toEqual([]);
  });

  it("never returns a key value", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockResolvedValue(jsonOk({ data: [] }));
    await writeConfig({ hench: { provider: "api" }, llm: { google: { api_key: `${SECRET}-google` } } });
    const res = await fetch(`${baseUrl}/api/llm/catalog`);
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text).google.readiness.apiKey).toBe(true);
  });
});

describe("validateCatalogModel — the execute route's per-run model check", () => {
  it("still accepts a live-only model the modal offered after the catalog cache expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockImplementation(async () => jsonOk({ data: [{ id: "claude-live-model-9" }] }));

    // The modal read the catalog, then the operator took longer than its cache lives.
    expect((await getCatalog()).claude.models).toContain("claude-live-model-9");
    vi.advanceTimersByTime(CATALOG_CACHE_TTL_MS + 1000);

    expect(await validateCatalogModel(projectDir, "claude", "claude-live-model-9")).toBeNull();
    expect(vendorCalls("anthropic")).toBe(2);
  });

  it("never waits on the vendor API for a built-in model", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    expect(await validateCatalogModel(projectDir, "claude", TIER_MODELS.claude.standard)).toBeNull();
    expect(vendorFetch).not.toHaveBeenCalled();
  });

  it("refuses a model in neither list", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", SECRET);
    vendorFetch.mockImplementation(async () => jsonOk({ data: [{ id: "claude-live-model-9" }] }));
    expect(await validateCatalogModel(projectDir, "claude", "claude-made-up-1"))
      .toBe('Model "claude-made-up-1" is not in the claude catalog.');
  });
});
