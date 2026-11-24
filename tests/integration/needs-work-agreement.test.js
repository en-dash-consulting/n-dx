/**
 * The Analysis page and the Graview projection must mark the same zones.
 *
 * Both show which parts of the codebase need work: the dashboard as the "!"
 * zones beside its Recommended fixes, the projection as each zone's
 * `needsWork` and `highlighted` flags. Both come from sourcevision's one
 * rule, `deriveNeedsWork` — the dashboard through `GET /api/sv/needs-work`
 * (web's domain gateway) and `zoneIssues`, the projection through graview's
 * sourcevision gateway and `readCode`. This test keeps it that way: a copy
 * of the attention threshold or the step limit on either side makes them
 * disagree about the fixture below.
 *
 * Runs against the built dist/ artifacts and a zones.json on disk.
 *
 * @see packages/sourcevision/src/analyzers/needs-work.ts
 * @see packages/web/src/server/routes-sourcevision.ts
 * @see packages/web/src/viewer/views/action-items.ts
 * @see packages/graview/src/sources/code.ts
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const zone = (id, cohesion, coupling, extra = {}) =>
  ({ id, name: id, description: "", files: [`src/${id}/a.ts`], entryPoints: [], cohesion, coupling, ...extra });

/**
 * More broken zones than the recommended steps, a zone flagged by its metrics
 * alone, one flagged and recommended, a suggestion and a crossing that name
 * zones by text, a healthy zone, and a sub-zone that is never marked.
 */
const ZONES = {
  zones: [
    ...Array.from({ length: 7 }, (_, i) => zone(`broken-${i}`, 0.8, 0.2)),
    zone("loose", 0.2, 0.1),
    zone("tangled-both", 0.1, 0.9),
    zone("admin", 0.9, 0.1),
    zone("web-viewer", 0.8, 0.3),
    zone("healthy", 0.9, 0.1, { subZones: [zone("child", 0.1, 0.9)] }),
  ],
  crossings: [],
  unzoned: [],
  findings: [
    ...Array.from({ length: 7 }, (_, i) => ({ type: "anti-pattern", pass: 1, scope: `broken-${i}`, severity: "critical", text: `broken-${i} is broken` })),
    { type: "anti-pattern", pass: 1, scope: "tangled-both", severity: "warning", text: "Everything imports everything" },
    { type: "suggestion", pass: 4, scope: "admin", severity: "warning", text: "Rename the admin helpers" },
    { type: "relationship", pass: 2, scope: "global", severity: "warning", text: "web-viewer imports src/admin/a.ts across a boundary" },
    { type: "suggestion", pass: 4, scope: "healthy", severity: "info", text: "Consider a README" },
  ],
};

let tmp;
let svDir;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), "needs-work-agreement-"));
  svDir = join(tmp, ".sourcevision");
  await mkdir(svDir, { recursive: true });
  await writeFile(join(svDir, "zones.json"), JSON.stringify(ZONES));
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** What `GET /api/sv/needs-work` answers, through the web route itself. */
async function servedNeedsWork() {
  const { handleSourcevisionRoute } = await import("../../packages/web/dist/server/routes-sourcevision.js");
  const res = {
    headersSent: false, writableEnded: false, status: 0, body: "",
    setHeader() {}, writeHead(status) { this.status = status; this.headersSent = true; return this; },
    end(body) { this.body = String(body ?? ""); this.writableEnded = true; },
  };
  const handled = handleSourcevisionRoute(
    { url: "/api/sv/needs-work", method: "GET", headers: {} },
    res,
    { projectDir: tmp, svDir, rexDir: join(tmp, ".rex"), dev: false },
  );
  expect(handled).toBe(true);
  expect(res.status).toBe(200);
  return JSON.parse(res.body);
}

describe("the needs-work set: the Analysis page and the Graview projection agree", () => {
  it("mark the same zones, with the same needs-work and highlighted split", async () => {
    const { zoneIssues } = await import("../../packages/web/dist/viewer/views/action-items.js");
    const { readCode } = await import("../../packages/graview/dist/sources/code.js");

    const served = await servedNeedsWork();
    const pageMarks = zoneIssues(served);
    const pageNeedsWork = Object.keys(served.zones).filter((id) => served.zones[id].needsWork).sort();

    const projected = readCode(svDir, {}, () => {}).nodes.filter((n) => n.kind === "zone");
    const mapNeedsWork = projected.filter((n) => n.needsWork).map((n) => n.id).sort();
    const mapHighlighted = projected.filter((n) => n.highlighted).map((n) => n.id).sort();

    expect([...mapNeedsWork, ...mapHighlighted].sort()).toEqual(Object.keys(pageMarks).sort());
    expect(mapNeedsWork).toEqual(pageNeedsWork);

    // The fixture exercises every treatment, so agreement is not agreement about nothing.
    expect(mapNeedsWork).toEqual([
      "admin", ...Array.from({ length: 7 }, (_, i) => `broken-${i}`), "tangled-both", "web-viewer",
    ].sort());
    expect(mapHighlighted).toEqual(["loose"]);
    expect(Object.keys(pageMarks)).not.toContain("healthy");
    expect(Object.keys(pageMarks)).not.toContain("child");
    for (const id of mapNeedsWork) {
      expect(projected.find((n) => n.id === id).recommendation, id).toBe(served.zones[id].recommendation);
    }
  });
});
