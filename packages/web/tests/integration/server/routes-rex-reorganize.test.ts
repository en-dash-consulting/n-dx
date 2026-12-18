/**
 * GET /api/rex/reorganize: a move proposal names the item, the parent it
 * leaves and the parent it joins, so the Reorganize panel can draw the move.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serializeDocument } from "@n-dx/rex";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute } from "../../../src/server/routes-rex/index.js";
import { describeMove } from "../../../src/server/routes-rex/health.js";
import {
  startRouteTestServer,
  removeTestDir,
  type RouteTestServer,
} from "../../helpers/server-route-test-support.js";

/** An epic, and a feature stranded at the top level that belongs under it. */
function makePRD() {
  return {
    schema: "rex/v1",
    title: "Reorganize fixture",
    items: [
      {
        id: "epic-auth",
        title: "User authentication",
        status: "pending",
        level: "epic",
        children: [
          { id: "feat-session", title: "Session storage", status: "pending", level: "feature" },
        ],
      },
      {
        id: "feat-login",
        title: "User authentication login form",
        status: "pending",
        level: "feature",
      },
    ],
  };
}

describe("GET /api/rex/reorganize move proposals", () => {
  let tmpDir: string;
  let server: RouteTestServer;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-reorg-"));
    const rexDir = join(tmpDir, ".rex");
    const svDir = join(tmpDir, ".sourcevision");
    await mkdir(rexDir, { recursive: true });
    await mkdir(svDir, { recursive: true });
    await writeFile(join(rexDir, "prd.md"), serializeDocument(makePRD() as never));
    const ctx: ServerContext = { projectDir: tmpDir, svDir, rexDir, dev: false };
    server = await startRouteTestServer((req, res) => handleRexRoute(req, res, ctx));
  });

  afterEach(async () => {
    await server.close();
    await removeTestDir(tmpDir);
  });

  it("carries the from and to parent ids and titles on a structural move", async () => {
    const res = await fetch(`${server.baseUrl}/api/rex/reorganize?mode=fast`);
    expect(res.status).toBe(200);
    const body = await res.json();
    const move = body.structural.proposals.find((p: { type: string }) => p.type === "move");
    expect(move).toBeDefined();
    expect(move.reason).toContain("User authentication");
    expect(move.move).toEqual({
      itemId: "feat-login",
      itemTitle: "User authentication login form",
      itemType: "feature",
      fromParentId: null,
      fromParentTitle: null,
      toParentId: "epic-auth",
      toParentTitle: "User authentication",
    });
  });
});

describe("describeMove", () => {
  const items = makePRD().items as never;

  it("reads the current parent from the tree (an LLM reparent names only the target)", () => {
    expect(describeMove(items, "feat-session", null)).toEqual({
      itemId: "feat-session",
      itemTitle: "Session storage",
      itemType: "feature",
      fromParentId: "epic-auth",
      fromParentTitle: "User authentication",
      toParentId: null,
      toParentTitle: null,
    });
  });

  it("reads an empty target id as the top level, as rex's move does", () => {
    // An LLM reparent may send `"newParentId": ""`; applying it moves the item
    // to the root, so the picture must not draw a move to a blank parent.
    expect(describeMove(items, "feat-session", "")).toMatchObject({
      fromParentId: "epic-auth",
      toParentId: null,
      toParentTitle: null,
    });
  });

  it("is null for an item that is not in the tree", () => {
    expect(describeMove(items, "missing", "epic-auth")).toBeNull();
  });

  it("is null for a target that is not in the tree", () => {
    // An LLM reparent can name a parent the PRD does not hold; rex's move
    // refuses it, so the panel shows the reason text, not a move picture.
    expect(describeMove(items, "feat-session", "missing")).toBeNull();
  });
});
