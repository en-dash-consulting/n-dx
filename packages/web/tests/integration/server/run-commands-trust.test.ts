/**
 * The dashboard's start asks for the folder's trust once more right before it
 * starts: the request can take its time to arrive.
 *
 * @see src/server/routes-run-commands.ts
 */
import { request } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { handleRunCommandsRoute } from "../../../src/server/routes-run-commands.js";
import type { ServerContext } from "../../../src/server/types.js";
import { startRouteTestServer } from "../../helpers/server-route-test-support.js";
import { removeTempDir } from "../../helpers/temp-dir.js";

const trust = vi.hoisted(() => ({ restricted: false, asked: 0 }));
const startRun = vi.hoisted(() => vi.fn());
vi.mock("@n-dx/llm-client", async (original) => ({
  ...await original<object>(),
  isRepoRestricted: () => { trust.asked++; return trust.restricted; },
}));
vi.mock("../../../src/server/run-slot.js", async (original) => ({ ...await original<object>(), startRun }));

it("starts nothing when the folder stopped being trusted while the request arrived", async () => {
  const dir = mkdtempSync(join(tmpdir(), "run-trust-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "shop", scripts: { dev: "node -e 0" } }));
  const ctx: ServerContext = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
  const { port, close } = await startRouteTestServer((req, res) => handleRunCommandsRoute(req, res, ctx));
  try {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request({ port, host: "127.0.0.1", method: "POST", path: "/api/run-commands/start" }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.write('{"id":');
      vi.waitFor(() => expect(trust.asked).toBe(1), { timeout: 10_000 }).then(() => {
        trust.restricted = true;
        req.end('"npm:dev"}');
      }, reject);
    });
    expect(status).toBe(403);
    expect(startRun).not.toHaveBeenCalled();
  } finally {
    await close();
    await removeTempDir(dir);
  }
});
