import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ServerContext } from "../../../src/server/types.js";
import { handleHenchRoute, resetHenchRouteStateForTests } from "../../../src/server/routes-hench.js";
import { startRouteTestServer, removeTestDir, type RouteTestServer } from "../../helpers/server-route-test-support.js";

describe("POST /api/hench/sandbox/off", () => {
  let dir: string;
  let server: RouteTestServer;

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    dir = await mkdtemp(join(tmpdir(), "hench-sandbox-off-"));
    await mkdir(join(dir, ".rex"), { recursive: true });
    await mkdir(join(dir, ".hench", "runs"), { recursive: true });
    await writeFile(join(dir, ".hench", "config.json"), JSON.stringify({ schema: "hench/v1" }));
    const ctx: ServerContext = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
    server = await startRouteTestServer((req, res) => Promise.resolve(handleHenchRoute(req, res, ctx)));
  });

  afterEach(async () => {
    await server.close();
    await removeTestDir(dir);
  });

  const post = (body: unknown) =>
    fetch(`${server.baseUrl}/api/hench/sandbox/off`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("writes nothing without an explicit confirmation", async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("explicit confirmation");
    expect(existsSync(join(dir, ".n-dx.local.json"))).toBe(false);
  });

  it("creates the local config with the sandbox off, and names the file", async () => {
    const res = await post({ confirm: true });
    expect(res.status).toBe(200);
    const file = join(dir, ".n-dx.local.json");
    expect(await res.json()).toEqual({ localFile: file, created: true });
    expect(JSON.parse(readFileSync(file, "utf-8"))).toEqual({ sandbox: { mode: "off" } });

    const again = await post({ confirm: true });
    expect(await again.json()).toEqual({ localFile: file, created: false });
  });
});
