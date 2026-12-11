/**
 * Plan's area routes: the code scan (propose or write, by `rex.areaScan`) and
 * adding areas, by hand or from an accepted scan.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute } from "../../../src/server/routes-rex/index.js";
import type { AddAreasResponse, AreaScanResponse } from "../../../src/server/routes-rex/product-areas.js";
import type { AddAreasResult, AreaScanOutcome } from "../../../src/viewer/views/area-scan-model.js";
import type { ProductMap } from "../../../src/viewer/views/product-model.js";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";

// The viewer's copies of the wire shapes; a drift fails `pnpm typecheck`.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameScan: Same<AreaScanResponse, AreaScanOutcome> = true;
const sameAdd: Same<AddAreasResponse, AddAreasResult> = true;
void [sameScan, sameAdd];

const FIXTURE = resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree");

const files = (dir: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${dir}/f${i}.ts`);
const ZONES = {
  zones: [
    { id: "checkout-ui", name: "Checkout", description: "Paying", files: files("src/checkout", 5) },
    { id: "catalog", name: "Catalog", description: "Browsing products", files: files("src/catalog", 8) },
    { id: "search", name: "Search", description: "Finding products", files: files("src/search", 4) },
  ],
};

async function serve(ctx: ServerContext, frames: unknown[]): Promise<{ server: Server; base: string }> {
  const server = createServer(async (req, res) => {
    if (!(await handleRexRoute(req, res, ctx, (frame) => frames.push(frame)))) {
      res.writeHead(404);
      res.end("Not found");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const addr = server.address();
  return { server, base: `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/api/rex` };
}

describe("product area routes on a v2 tree", () => {
  let tmpDir: string;
  let server: Server;
  let base: string;
  let frames: unknown[];

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "rex-v2-areas-"));
    const rexDir = join(tmpDir, ".rex");
    const svDir = join(tmpDir, ".sourcevision");
    mkdirSync(svDir, { recursive: true });
    cpSync(FIXTURE, rexDir, { recursive: true });
    writeFileSync(join(svDir, "zones.json"), JSON.stringify(ZONES));
    frames = [];
    ({ server, base } = await serve({ projectDir: tmpDir, svDir, rexDir, dev: false }, frames));
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  const post = async (path: string, body?: unknown) => {
    const res = await fetch(`${base}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json() };
  };
  const areaTitles = async (): Promise<string[]> => {
    const map = (await (await fetch(`${base}/product`)).json()).map as ProductMap;
    return map.areas.map((a) => a.title);
  };

  it("scan proposes by default: areas from the analysis, none the map has, nothing written", async () => {
    const before = await areaTitles();
    expect(before).toContain("Checkout");
    const { status, body } = await post("product/areas/scan");
    expect(status).toBe(200);
    const outcome = body as AreaScanOutcome;
    expect(outcome.mode).toBe("propose");
    expect(outcome.added).toEqual([]);
    expect(outcome.scan.analysisPresent).toBe(true);
    expect(outcome.scan.areas.map((a) => a.title)).toEqual(["Catalog", "Search"]);
    expect(outcome.scan.skipped).toEqual([{ title: "Checkout", duplicateOf: "Checkout" }]);
    expect(await areaTitles()).toEqual(before);
    expect(frames).toEqual([]);
  });

  it("scan writes at once when rex.areaScan is write, and a second scan adds nothing", async () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({ rex: { areaScan: "write" } }));
    const { status, body } = await post("product/areas/scan");
    expect(status).toBe(200);
    const outcome = body as AreaScanOutcome;
    expect(outcome.mode).toBe("write");
    expect(outcome.added.map((a) => a.title)).toEqual(["Catalog", "Search"]);
    expect(await areaTitles()).toEqual(expect.arrayContaining(["Checkout", "Catalog", "Search"]));
    expect(frames).toHaveLength(1);

    const again = (await post("product/areas/scan")).body as AreaScanOutcome;
    expect(again.added).toEqual([]);
    expect(again.scan.areas).toEqual([]);
    expect(frames).toHaveLength(1);
  });

  it.each(["propose", "write"] as const)("fits scan proposals to the Add limits in %s mode", async (mode) => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({ rex: { areaScan: mode } }));
    const prefix = "a".repeat(119);
    writeFileSync(join(tmpDir, ".sourcevision", "zones.json"), JSON.stringify({
      zones: [
        ...ZONES.zones,
        { id: "long", name: prefix + " invoices", description: "d".repeat(2001), files: files("src/long", 6) },
        { id: "collision", name: prefix + " records", files: files("src/collision", 5) },
      ],
    }));

    const { status, body } = await post("product/areas/scan");
    expect(status).toBe(200);
    const outcome = body as AreaScanOutcome;
    const title = prefix + "…";
    expect(outcome.scan.areas.map((area) => area.title)).toEqual(["Catalog", title, "Search"]);
    expect(outcome.scan.areas[1]?.summary).toBe("d".repeat(1999) + "…");
    expect(outcome.scan.skipped).toContainEqual({ title, duplicateOf: title });
    if (mode === "propose") {
      const areas = outcome.scan.areas.map(({ title, summary }) => ({ title, summary }));
      expect((await post("product/areas", { areas, source: "scan" })).status).toBe(200);
    }
    expect(await areaTitles()).toEqual(expect.arrayContaining(["Catalog", title, "Search"]));
  });

  it("pages across the shared limit without writing when automatic add is enabled", async () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({ rex: { areaScan: "write" } }));
    const lookalikes = Array.from({ length: 11 }, (_, i) => ({
      id: `checkout-${i}`, name: `Checkout service ${i}`, files: files(`src/checkout-${i}`, 4),
    }));
    writeFileSync(join(tmpDir, ".sourcevision", "zones.json"), JSON.stringify({ zones: [...ZONES.zones, ...lookalikes] }));
    const before = await areaTitles();
    const first = await fetch(`${base}/product/areas/scan?offset=0`);
    expect(first.status).toBe(200);
    const { scan, mode, added } = await first.json() as AreaScanOutcome;
    expect(mode).toBe("propose");
    expect(added).toEqual([]);
    expect(scan.areas).toHaveLength(2);
    expect(scan.lookalikes).toHaveLength(8);
    expect(scan.more).toBe(3);
    expect(scan.nextOffset).toBe(10);

    const next = await fetch(`${base}/product/areas/scan?offset=${scan.nextOffset}`);
    expect(next.status).toBe(200);
    const page = (await next.json() as AreaScanOutcome).scan;
    expect(page.areas).toEqual([]);
    expect(page.more).toBe(0);
    expect(page.nextOffset).toBeUndefined();
    expect([...scan.lookalikes, ...page.lookalikes].map((area) => area.title).sort())
      .toEqual(lookalikes.map((area) => area.name).sort());
    expect(await areaTitles()).toEqual(before);
    expect(frames).toEqual([]);
  });

  it("scan still completes with no analysis, reading the folders", async () => {
    rmSync(join(tmpDir, ".sourcevision", "zones.json"));
    for (const name of ["api", "site"]) {
      mkdirSync(join(tmpDir, "packages", name), { recursive: true });
      writeFileSync(join(tmpDir, "packages", name, "index.ts"), "");
    }
    const outcome = (await post("product/areas/scan")).body as AreaScanOutcome;
    expect(outcome.scan.analysisPresent).toBe(false);
    expect(outcome.scan.basis).toBe("folders");
    expect(outcome.scan.areas.map((a) => a.title)).toEqual(["Api", "Site"]);
  });

  it("a write-mode scan reports a look-alike and does not add it", async () => {
    writeFileSync(join(tmpDir, ".n-dx.json"), JSON.stringify({ rex: { areaScan: "write" } }));
    rmSync(join(tmpDir, ".sourcevision", "zones.json"));
    for (const name of ["checkout-service", "site"]) {
      mkdirSync(join(tmpDir, "packages", name), { recursive: true });
      writeFileSync(join(tmpDir, "packages", name, "index.ts"), "");
    }
    const outcome = (await post("product/areas/scan")).body as AreaScanOutcome;
    expect(outcome.scan.lookalikes.map((a) => [a.title, a.resembles])).toEqual([["Checkout Service", "Checkout"]]);
    expect(outcome.added.map((a) => a.title)).toEqual(["Site"]);
    expect(await areaTitles()).not.toContain("Checkout Service");
  });

  it("adds accepted areas, each with a capability a change can be placed on", async () => {
    const { status, body } = await post("product/areas", { source: "scan", areas: [{ title: "Catalog", summary: "Browsing products." }, { title: "Search" }] });
    expect(status).toBe(200);
    const result = body as AddAreasResult;
    expect(result.added.map((a) => a.slug)).toEqual(["catalog", "search"]);
    expect(result.skipped).toEqual([]);
    expect(frames).toHaveLength(1);

    const area = (await (await fetch(`${base}/product/area/catalog`)).json()).area;
    expect(area.title).toBe("Catalog");
    expect(area.capabilities.map((c: { title: string }) => c.title)).toEqual(["Catalog as built"]);
    expect(existsSync(join(tmpDir, ".rex", "product", "catalog", "index.md"))).toBe(true);
  });

  it("refuses one area by hand that the map already has", async () => {
    const { status, body } = await post("product/areas", { areas: [{ title: "checkout" }] });
    expect(status).toBe(409);
    expect(body.error).toContain("already has an area named");
    expect(frames).toEqual([]);
  });

  it.each([
    [{}, "Missing required field: areas"],
    [{ areas: [] }, "Missing required field: areas"],
    [{ areas: [{ title: "  " }] }, "Every area needs a title."],
    [{ areas: [{ title: "x".repeat(121) }] }, "at most 120 characters"],
    [{ areas: [{ title: "Ok", summary: 3 }] }, "summary must be text"],
    [{ areas: Array.from({ length: 26 }, (_, i) => ({ title: `Area ${i}` })) }, "At most 25"],
  ])("refuses a malformed add %#", async (payload, message) => {
    const { status, body } = await post("product/areas", payload);
    expect(status).toBe(400);
    expect(body.error).toContain(message);
  });
});

describe("product area routes on a v1 tree", () => {
  let tmpDir: string;
  let server: Server;
  let base: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "rex-v1-areas-"));
    const rexDir = join(tmpDir, ".rex");
    const svDir = join(tmpDir, ".sourcevision");
    mkdirSync(join(rexDir, "prd_tree"), { recursive: true });
    mkdirSync(svDir, { recursive: true });
    ({ server, base } = await serve({ projectDir: tmpDir, svDir, rexDir, dev: false }, []));
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each([
    ["product/areas/scan", undefined],
    ["product/areas", { areas: [{ title: "Catalog" }] }],
  ])("POST /%s refuses and writes nothing", async (path, payload) => {
    const res = await fetch(`${base}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("v1");
    expect(existsSync(join(tmpDir, ".rex", "product"))).toBe(false);
  });
});
