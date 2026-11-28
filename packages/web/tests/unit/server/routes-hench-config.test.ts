import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import { detectRepoLanguage, evaluateRepoTrust, guardBaselineForLanguage, holdConfigForRun } from "@n-dx/llm-client";
import type { ServerContext } from "../../../src/server/types.js";
import { handleHenchRoute } from "../../../src/server/routes-hench.js";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";

/** Minimal hench config for testing. */
function makeConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: "hench/v1",
    provider: "cli",
    model: "sonnet",
    maxTurns: 50,
    maxTokens: 8192,
    tokenBudget: 0,
    rexDir: ".rex",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    loopPauseMs: 2000,
    maxFailedAttempts: 3,
    guard: {
      blockedPaths: [".hench/**", ".rex/**", ".git/**"],
      allowedCommands: ["npm", "git", "tsc"],
      commandTimeout: 30000,
      maxFileSize: 1048576,
    },
    retry: {
      maxRetries: 3,
      baseDelayMs: 2000,
      maxDelayMs: 30000,
    },
    ...overrides,
  };
}

/** Start a test server that routes through handleHenchRoute. */
function startTestServer(ctx: ServerContext): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      res.setHeader("Access-Control-Allow-Origin", "*");
      const result = handleHenchRoute(req, res, ctx);
      if (result instanceof Promise) {
        if (await result) return;
      } else if (result) {
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ server, port });
    });
  });
}

describe("Hench Config API routes", () => {
  let tmpDir: string;
  let henchDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "hench-config-api-"));
    henchDir = join(tmpDir, ".hench");
    await mkdir(henchDir, { recursive: true });
    await mkdir(join(henchDir, "runs"), { recursive: true });

    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir: join(tmpDir, ".rex"),
      dev: false,
    };

    // Write default config
    await writeFile(
      join(henchDir, "config.json"),
      JSON.stringify(makeConfig(), null, 2) + "\n",
    );

    const result = await startTestServer(ctx);
    server = result.server;
    port = result.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  // ── GET /api/hench/config ──────────────────────────────────────────

  it("GET /api/hench/config returns config and field metadata", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.config).toBeDefined();
    expect(body.fields).toBeDefined();
    expect(Array.isArray(body.fields)).toBe(true);

    // Check config values
    expect(body.config.provider).toBe("cli");
    expect(body.config.model).toBe("sonnet");
  });

  it("GET /api/hench/config returns field metadata with impact", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`);
    const body = await res.json();

    const providerField = body.fields.find((f: { path: string }) => f.path === "provider");
    expect(providerField).toBeDefined();
    expect(providerField.label).toBe("Provider");
    expect(providerField.type).toBe("enum");
    expect(providerField.enumValues).toContain("cli");
    expect(providerField.enumValues).toContain("api");
    expect(providerField.impact).toBeTruthy();
    expect(providerField.value).toBe("cli");
    expect(providerField.isDefault).toBe(true);
  });

  it("GET /api/hench/config detects non-default values", async () => {
    // Write custom config
    await writeFile(
      join(henchDir, "config.json"),
      JSON.stringify(makeConfig({ model: "opus" }), null, 2) + "\n",
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`);
    const body = await res.json();

    const modelField = body.fields.find((f: { path: string }) => f.path === "model");
    expect(modelField.value).toBe("opus");
    expect(modelField.isDefault).toBe(false);
  });

  it("GET /api/hench/config returns 404 when no config exists", async () => {
    // Remove config
    await rm(join(henchDir, "config.json"));

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`);
    expect(res.status).toBe(404);
  });

  it("GET /api/hench/config includes nested field values", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`);
    const body = await res.json();

    const retryField = body.fields.find((f: { path: string }) => f.path === "retry.maxRetries");
    expect(retryField).toBeDefined();
    expect(retryField.value).toBe(3);
    expect(retryField.category).toBe("retry");
  });

  // ── PUT /api/hench/config ──────────────────────────────────────────

  it("PUT /api/hench/config updates a single field", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { model: "opus" } }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.applied).toHaveLength(1);
    expect(body.applied[0].path).toBe("model");
    expect(body.applied[0].oldValue).toBe("sonnet");
    expect(body.applied[0].newValue).toBe("opus");
    expect(body.applied[0].impact).toBeTruthy();

    // Verify persisted
    const raw = await readFile(join(henchDir, "config.json"), "utf-8");
    const saved = JSON.parse(raw);
    expect(saved.model).toBe("opus");
  });

  it("PUT /api/hench/config writes apiKeyEnv to .n-dx.local.json, leaving the checkout at baseline", async () => {
    // The trust review reads a non-default apiKeyEnv in .hench/config.json or
    // .n-dx.json as the repository's credential routing, which would leave the
    // user's own choice ignored until the checkout is trusted.
    const guard = { ...guardBaselineForLanguage(detectRepoLanguage(tmpDir)), commandTimeout: 30000, maxFileSize: 1048576 };
    await writeFile(join(henchDir, "config.json"), JSON.stringify(makeConfig({ guard }), null, 2) + "\n");
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ hench: { apiKeyEnv: "OLD_KEY" } }));
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { apiKeyEnv: "MY_ANTHROPIC_KEY" } }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.config.apiKeyEnv).toBe("MY_ANTHROPIC_KEY");

    const local = JSON.parse(await readFile(join(tmpDir, ".n-dx.local.json"), "utf-8"));
    expect(local.hench.apiKeyEnv).toBe("MY_ANTHROPIC_KEY");
    const saved = JSON.parse(await readFile(join(henchDir, "config.json"), "utf-8"));
    expect(saved.apiKeyEnv).toBe("ANTHROPIC_API_KEY");
    const shared = JSON.parse(await readFile(join(tmpDir, ".n-dx.json"), "utf-8"));
    expect(shared.hench).toBeUndefined();

    const home = await mkdtemp(join(tmpdir(), "hench-config-api-home-"));
    try {
      const evaluation = evaluateRepoTrust(tmpDir, { ndxHome: home });
      expect(evaluation.findings.map((f) => f.message)).toEqual([]);
      expect(evaluation.state).toBe("baseline");
    } finally {
      await rm(home, { recursive: true, force: true });
    }

    const get = await (await fetch(`http://127.0.0.1:${port}/api/hench/config`)).json();
    expect(get.config.apiKeyEnv).toBe("MY_ANTHROPIC_KEY");
  });

  it("PUT /api/hench/config answers 409 while a run holds n-dx's config, and writes neither file", async () => {
    const henchBefore = await readFile(join(henchDir, "config.json"), "utf-8");
    const release = holdConfigForRun(tmpDir);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes: { apiKeyEnv: "MY_ANTHROPIC_KEY", maxTurns: 12 } }),
      });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("config-held-by-run");
      expect(body.run.pid).toBe(process.pid);
      expect(body.error).toMatch(/Save again after the run ends/);
    } finally {
      release();
    }
    // All or nothing: the hench file's maxTurns did not land without the local key.
    expect(await readFile(join(henchDir, "config.json"), "utf-8")).toBe(henchBefore);
    await expect(readFile(join(tmpDir, ".n-dx.local.json"), "utf-8")).rejects.toThrow();
  });

  it("PUT /api/hench/config writes claudePath to .n-dx.local.json and removes it from .hench/config.json", async () => {
    // A non-bare claudePath in .hench/config.json is a vendor-cli-path
    // finding; claudePath is optional, so the hench file keeps no value.
    const guard = { ...guardBaselineForLanguage(detectRepoLanguage(tmpDir)), commandTimeout: 30000, maxFileSize: 1048576 };
    await writeFile(join(henchDir, "config.json"), JSON.stringify(makeConfig({ guard, claudePath: "/old/claude" }), null, 2) + "\n");
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { claudePath: "/x/claude" } }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).config.claudePath).toBe("/x/claude");

    const local = JSON.parse(await readFile(join(tmpDir, ".n-dx.local.json"), "utf-8"));
    expect(local.hench.claudePath).toBe("/x/claude");
    const saved = JSON.parse(await readFile(join(henchDir, "config.json"), "utf-8"));
    expect(Object.hasOwn(saved, "claudePath")).toBe(false);

    const home = await mkdtemp(join(tmpdir(), "hench-config-api-home-"));
    try {
      const evaluation = evaluateRepoTrust(tmpDir, { ndxHome: home });
      expect(evaluation.findings.map((f) => f.message)).toEqual([]);
      expect(evaluation.state).toBe("baseline");
    } finally {
      await rm(home, { recursive: true, force: true });
    }

    const get = await (await fetch(`http://127.0.0.1:${port}/api/hench/config`)).json();
    expect(get.config.claudePath).toBe("/x/claude");
  });

  it("PUT /api/hench/config leaves .hench/config.json untouched when .n-dx.local.json cannot be written", async () => {
    await writeFile(join(henchDir, "config.json"), JSON.stringify(makeConfig({ apiKeyEnv: "TRUSTED_KEY" }), null, 2) + "\n");
    await writeFile(join(tmpDir, ".n-dx.local.json"), "{ not json");
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { apiKeyEnv: "MY_ANTHROPIC_KEY" } }),
    });
    expect(res.status).toBe(500);
    const saved = JSON.parse(await readFile(join(henchDir, "config.json"), "utf-8"));
    expect(saved.apiKeyEnv).toBe("TRUSTED_KEY");
    expect(await readFile(join(tmpDir, ".n-dx.local.json"), "utf-8")).toBe("{ not json");
  });

  it("PUT /api/hench/config updates multiple fields", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: { model: "opus", maxTurns: 100 },
      }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.applied).toHaveLength(2);
    expect(body.config.model).toBe("opus");
    expect(body.config.maxTurns).toBe(100);
  });

  it("PUT /api/hench/config updates nested fields", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: { "retry.maxRetries": 5 },
      }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.config.retry.maxRetries).toBe(5);
  });

  it("PUT /api/hench/config rejects unknown fields", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { nonexistent: "foo" } }),
    });
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error).toContain("Unknown field");
  });

  it("PUT /api/hench/config rejects invalid number values", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { maxTurns: "not-a-number" } }),
    });
    expect(res.status).toBe(400);
  });

  it("PUT /api/hench/config rejects negative numbers", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { maxTurns: -1 } }),
    });
    expect(res.status).toBe(400);
  });

  it("PUT /api/hench/config rejects invalid enum values", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { provider: "invalid" } }),
    });
    expect(res.status).toBe(400);
  });

  it("PUT /api/hench/config rejects missing changes object", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "opus" }),
    });
    expect(res.status).toBe(400);
  });

  it("PUT /api/hench/config rejects invalid JSON", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: "not-json",
    });
    expect(res.status).toBe(400);
  });

  it("PUT /api/hench/config returns impact descriptions", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { provider: "api" } }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.applied[0].impact).toContain("API");
  });

  it("PUT /api/hench/config validates array fields", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: { "guard.allowedCommands": ["npm", "git", "pnpm"] },
      }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.config.guard.allowedCommands).toEqual(["npm", "git", "pnpm"]);
  });

  it("PUT /api/hench/config rejects non-array for array fields", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: { "guard.allowedCommands": "npm" },
      }),
    });
    expect(res.status).toBe(400);
  });

  it("PUT /api/hench/config rejects values hench's schema would refuse", async () => {
    // Each of these passed the old gate and wrote a config that
    // HenchConfigSchema rejects, so the next `ndx work` refused to start.
    const refused: Array<[string, unknown]> = [
      ["provider", ["cli"]],                // String(["cli"]) === "cli"
      ["guard.allowedCommands", [1, null]], // z.array(z.string())
      ["guard.blockedPaths", ["ok", 2]],
      ["guard.commandTimeout", 0],          // z.number().positive()
      ["maxTokens", 0],
      ["tokenBudget", 1.5],                 // z.number().int()
    ];

    const before = await readFile(join(henchDir, "config.json"), "utf-8");
    for (const [path, value] of refused) {
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes: { [path]: value } }),
      });
      expect(res.status, `${path}=${JSON.stringify(value)}`).toBe(400);
      expect(await readFile(join(henchDir, "config.json"), "utf-8")).toBe(before);
    }
  });

  it("PUT /api/hench/config rejects a non-finite number", async () => {
    const before = await readFile(join(henchDir, "config.json"), "utf-8");
    // Infinity has no JSON literal; 1e999 is how it arrives over the wire, and
    // JSON.stringify would write it back out as null.
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: '{"changes":{"guard.maxFileSize":1e999}}',
    });
    expect(res.status).toBe(400);
    expect(await readFile(join(henchDir, "config.json"), "utf-8")).toBe(before);
  });

  // ── PUT /api/hench/config — vendor-aware provider validation ────────

  it("PUT /api/hench/config rejects a provider the active vendor does not support", async () => {
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "google" } }));
    const before = await readFile(join(henchDir, "config.json"), "utf-8");

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { provider: "cli" } }),
    });
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error).toContain("google");
    expect(body.error).toContain("api");
    // Naming both the vendor and its allowed providers, per the acceptance
    // criterion — and the file must stay untouched, same as every other
    // rejected write in this suite.
    expect(await readFile(join(henchDir, "config.json"), "utf-8")).toBe(before);
  });

  it.each(["cli", "api"])("PUT /api/hench/config accepts Codex %s", async (provider) => {
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { provider } }),
    });
    expect(res.status).toBe(200);
  });

  it("PUT /api/hench/config accepts either provider when no vendor is configured", async () => {
    // No .n-dx.json at all — matches the pre-existing "returns impact
    // descriptions" test above, which writes provider=api with no vendor set.
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { provider: "api" } }),
    });
    expect(res.status).toBe(200);
  });

  it("PUT /api/hench/config leaves the file untouched when one change in a batch is invalid", async () => {
    const before = await readFile(join(henchDir, "config.json"), "utf-8");
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: { model: "opus", "guard.commandTimeout": 0 },
      }),
    });
    expect(res.status).toBe(400);
    expect(await readFile(join(henchDir, "config.json"), "utf-8")).toBe(before);
  });
});
