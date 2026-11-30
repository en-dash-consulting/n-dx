/**
 * A dashboard settings save made while a run holds n-dx's config is refused
 * with a 409, writes nothing, and keeps nothing to apply later (b3d2d62d,
 * decision D3 option a). The deferral it replaces reported such a save as
 * made while it waited in the server's memory.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { holdConfigForRun, protectedConfigChangedSinceRun, recordProtectedConfig } from "@n-dx/llm-client";
import { CONFIG_HELD_BY_RUN, ConfigHeldByRunError } from "../../../src/server/config-write-gate.js";
import { writeNdxConfig } from "../../../src/server/ndx-config-file.js";
import { updateLocalConfigBlock } from "../../../src/server/local-config-write.js";
import { writeWebValues } from "../../../src/server/sidecar/web-config.js";
import { handleFeaturesRoute } from "../../../src/server/routes-features.js";
import { startRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];
const SHARED = JSON.stringify({ web: { port: 3117 } });

let dir: string;
let release: (() => void) | null = null;

function shared(): string {
  return readFileSync(join(dir, ".n-dx.json"), "utf-8");
}

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "web-config-gate-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".n-dx.json"), SHARED);
  recordProtectedConfig(dir, PATHS);
});

afterEach(() => {
  release?.();
  release = null;
  rmSync(dir, { recursive: true, force: true });
});

describe("a settings save while a run holds the config", () => {
  it("is refused, naming the run, and writes nothing to any of n-dx's config files", () => {
    release = holdConfigForRun(dir);
    const refusal = (write: () => unknown): ConfigHeldByRunError => {
      try {
        write();
      } catch (err) {
        if (err instanceof ConfigHeldByRunError) return err;
        throw err;
      }
      throw new Error("the save was not refused");
    };

    const err = refusal(() => writeNdxConfig(dir, { web: { port: 3117 }, cli: { timeoutMs: 5000 } }));
    expect(err.status).toBe(409);
    expect(err.hold.pid).toBe(process.pid);
    expect(err.message).toContain(`pid ${process.pid}`);
    expect(err.message).toContain("Save again after the run ends");
    // Names the file to remove when no run is behind the hold.
    expect(err.message).toContain(`remove ${err.hold.path}`);
    refusal(() => updateLocalConfigBlock(dir, "connections", () => ({ github: { kind: "github" } })));
    refusal(() => writeWebValues(dir, [{ path: ["sidecar", "enabled"], value: true, local: false }]));

    expect(shared()).toBe(SHARED);
    expect(() => readFileSync(join(dir, ".n-dx.local.json"))).toThrow();
  });

  it("leaves nothing behind to land after the run", () => {
    release = holdConfigForRun(dir);
    expect(() => writeNdxConfig(dir, { cli: { timeoutMs: 5000 } })).toThrow(ConfigHeldByRunError);
    release();
    release = null;
    // The run is over: the refused save is gone, and a new save lands as n-dx's own.
    expect(shared()).toBe(SHARED);
    writeNdxConfig(dir, { web: { port: 4000 } });
    expect(JSON.parse(shared())).toEqual({ web: { port: 4000 } });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("is not refused by the hold of a run whose process has exited", () => {
    mkdirSync(join(dir, ".hench", "locks"), { recursive: true });
    // A pid no live process has: the hold of a killed run, or a forgery naming nobody.
    writeFileSync(join(dir, ".hench", "locks", "config-run-999999.json"), JSON.stringify({ pid: 999999, startedAt: "x" }));
    writeNdxConfig(dir, { web: { port: 5000 } });
    expect(JSON.parse(shared())).toEqual({ web: { port: 5000 } });
  });
});

describe("PUT /api/features while a run holds the config", () => {
  let server: RouteTestServer;

  beforeEach(async () => {
    server = await startRouteTestServer((req, res) => handleFeaturesRoute(req, res, { projectDir: dir } as never));
  });

  afterEach(async () => {
    await server.close();
  });

  const put = (): Promise<Response> =>
    fetch(`${server.baseUrl}/api/features`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { "rex.showTokenBudget": true } }),
    });

  it("answers 409 saying a run is in progress and to save again after it, and writes nothing", async () => {
    release = holdConfigForRun(dir);
    const res = await put();
    expect(res.status).toBe(409);
    const body = await res.json() as { error: string; code: string; run: { pid: number; startedAt: string; hold: string } };
    expect(body.code).toBe(CONFIG_HELD_BY_RUN);
    expect(body.run.pid).toBe(process.pid);
    expect(typeof body.run.startedAt).toBe("string");
    expect(body.run.hold).toMatch(/config-run-\d+\.json$/);
    expect(body.error).toMatch(/A run is in progress/);
    expect(body.error).toMatch(/Save again after the run ends/);
    expect(shared()).toBe(SHARED);
  });

  it("saves as before once the run has let go", async () => {
    release = holdConfigForRun(dir);
    release();
    release = null;
    const res = await put();
    expect(res.status).toBe(200);
    expect(JSON.parse(shared())).toEqual({ web: { port: 3117 }, features: { rex: { showTokenBudget: true } } });
  });
});
