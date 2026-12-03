/**
 * The PRD Graph's introducing-commit lookup on both PRD layouts.
 *
 * The graph payload carries each PRD node's `itemPath` — its own Markdown
 * file, project-relative — and `/api/prd-origin?path=<itemPath>` resolves the
 * commit that added that file. The route used to build
 * `<rexDir>/prd_tree/<path>/index.md` and the payload sent no path at all, so
 * the detail panel's origin section was empty on every node, and could never
 * have worked on a v2 tree.
 *
 * Real git, real rex trees: the v2 fixture tree and a v1 `prd_tree/` written
 * by rex's own serializer, with two same-titled siblings so their folder names
 * come from disambiguation rather than the title alone.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { serializeFolderTree, SLUG_RULE_VERSION, TREE_META_FILENAME } from "@n-dx/rex";
import { PRD_TREE_DIRNAME, resolveStore, parseFolderTree } from "../../src/server/rex-gateway.js";
import type { PRDDocument, PRDItem } from "../../src/server/rex-gateway.js";
import type { ServerContext } from "../../src/server/types.js";
import { buildMergeGraph, locatePrdItemFiles, type PrdNode } from "../../src/server/merge-history.js";
import { clearMergeGraphCaches, handleMergeGraphRoute } from "../../src/server/routes-merge-graph.js";
import { startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";
import { removeTempDir } from "../helpers/temp-dir.js";

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../..");
const V2_FIXTURE = resolve(WEB_PKG, "../rex/tests/fixtures/v2-tree");
const CHANGE_ID = "c0000000-0000-4000-8000-000000000001";
const TASK_ID = "c0000000-0000-4000-8000-000000000002";

const TRAILER = "Co-Authored-By: Claude <noreply@anthropic.com>";

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=hal@example.com", "-c", "user.name=Hal", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/** Init a repo at `dir`, commit everything with a co-author trailer, return the commit sha. */
function commitAll(dir: string, subject: string): string {
  git(dir, "init", "--quiet", "--initial-branch=main");
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", subject, "-m", TRAILER);
  return git(dir, "rev-parse", "HEAD").trim();
}

function ctxFor(dir: string): ServerContext {
  return { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
}

function prdNodes(ctx: ServerContext, doc: PRDDocument): Map<string, PrdNode> {
  const graph = buildMergeGraph({
    projectDir: ctx.projectDir,
    rexDir: ctx.rexDir,
    loadPRD: () => doc,
    listHenchRuns: () => [],
  });
  return new Map(
    graph.nodes.filter((n): n is PrdNode => n.kind === "prd").map((n) => [n.id, n]),
  );
}

async function origin(server: RouteTestServer, path: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${server.baseUrl}/api/prd-origin?path=${encodeURIComponent(path)}`);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

let root: string;

beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-prd-origin-")));
  clearMergeGraphCaches();
});

afterAll(async () => {
  clearMergeGraphCaches();
  if (root) await removeTempDir(root);
});

describe("PRD origin on a v2 tree", () => {
  let ctx: ServerContext;
  let sha: string;
  let nodes: Map<string, PrdNode>;
  let server: RouteTestServer;

  beforeAll(async () => {
    const dir = join(root, "v2");
    mkdirSync(dir);
    cpSync(V2_FIXTURE, join(dir, ".rex"), { recursive: true });
    sha = commitAll(dir, "feat: plan Apple Pay");
    ctx = ctxFor(dir);
    nodes = prdNodes(ctx, await (await resolveStore(ctx.rexDir)).loadDocument());
    server = await startRouteTestServer((req, res) => handleMergeGraphRoute(req, res, ctx));
  });

  afterAll(async () => {
    await server?.close();
  });

  it("the graph payload names each change's and task's own file", () => {
    expect(nodes.get(CHANGE_ID)?.itemPath).toBe(".rex/changes/add-apple-pay/index.md");
    expect(nodes.get(TASK_ID)?.itemPath).toBe(".rex/changes/add-apple-pay/wire-the-button.md");
  });

  it("resolves a change's and a task's introducing commit, with author and co-authors", async () => {
    for (const id of [CHANGE_ID, TASK_ID]) {
      const { status, body } = await origin(server, nodes.get(id)!.itemPath!);
      expect(status).toBe(200);
      expect(body.origin).toMatchObject({
        sha,
        author: "Hal",
        authorEmail: "hal@example.com",
        subject: "feat: plan Apple Pay",
        coAuthors: [{ name: "Claude", email: "noreply@anthropic.com" }],
      });
    }
  });

  it("rejects a path outside the rex directory, or not an item file", async () => {
    writeFileSync(join(ctx.projectDir, "outside.md"), "---\nid: x\n---\n");
    for (const path of ["outside.md", ".rex-other/changes/x/index.md", ".rex/../outside.md", ".rex", ".rex/config.json", "C:/outside.md"]) {
      const { status } = await origin(server, path);
      expect(status, path).toBe(400);
    }
  });
});

describe("PRD origin on a v1 prd_tree", () => {
  const items = [
    {
      id: "e1", title: "Payments", level: "epic", status: "pending",
      children: [
        {
          id: "f1", title: "Wallets", level: "feature", status: "pending",
          children: [
            { id: "t1", title: "Wire it", level: "task", status: "pending" },
            { id: "t2", title: "Wire it", level: "task", status: "pending", children: [
              { id: "s1", title: "Check it", level: "subtask", status: "pending" },
            ] },
          ],
        },
      ],
    },
  ] as PRDItem[];
  let ctx: ServerContext;
  let sha: string;
  let nodes: Map<string, PrdNode>;
  let server: RouteTestServer;

  beforeAll(async () => {
    const dir = join(root, "v1");
    mkdirSync(join(dir, ".rex"), { recursive: true });
    await serializeFolderTree(items, join(dir, ".rex", PRD_TREE_DIRNAME));
    writeFileSync(
      join(dir, ".rex", TREE_META_FILENAME),
      JSON.stringify({ title: "v1", schema: "rex/v1", slugRule: SLUG_RULE_VERSION }),
    );
    sha = commitAll(dir, "feat: plan payments");
    ctx = ctxFor(dir);
    const { items: parsed } = await parseFolderTree(join(ctx.rexDir, PRD_TREE_DIRNAME));
    nodes = prdNodes(ctx, { schema: "rex/v1", title: "v1", items: parsed });
    server = await startRouteTestServer((req, res) => handleMergeGraphRoute(req, res, ctx));
  });

  afterAll(async () => {
    await server?.close();
  });

  it("the graph payload names every item's own file under prd_tree/, same-titled siblings apart", () => {
    const paths = ["e1", "f1", "t1", "t2", "s1"].map((id) => nodes.get(id)?.itemPath);
    for (const [i, path] of paths.entries()) {
      expect(path, `item ${i}`).toMatch(/^\.rex\/prd_tree\/.+\.md$/);
      expect(readFileSync(join(ctx.projectDir, path!), "utf-8")).toMatch(
        new RegExp(`^id:\\s*"?${["e1", "f1", "t1", "t2", "s1"][i]}"?\\s*$`, "m"),
      );
    }
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("resolves the introducing commit under prd_tree/", async () => {
    const { status, body } = await origin(server, nodes.get("t2")!.itemPath!);
    expect(status).toBe(200);
    expect(body.origin).toMatchObject({ sha, author: "Hal", coAuthors: [{ name: "Claude", email: "noreply@anthropic.com" }] });
  });
});

describe("locatePrdItemFiles", () => {
  it("finds a top-level v2 change still in the Inbox", () => {
    const rexDir = join(root, "inbox", ".rex");
    mkdirSync(join(rexDir, "changes", "inbox", "fix-typo"), { recursive: true });
    writeFileSync(join(rexDir, "changes", "inbox", "fix-typo", "index.md"), "---\nid: \"c9\"\n---\n");
    writeFileSync(join(rexDir, "changes", "inbox", "fix-typo", "spell-check.md"), "---\nid: \"k9\"\n---\n");
    const files = locatePrdItemFiles(rexDir, [
      {
        id: "c9", title: "Fix typo", type: "change", slug: "fix-typo", level: "epic", status: "pending",
        children: [{ id: "k9", title: "Spell check", type: "task", slug: "spell-check", level: "task", status: "pending" }],
      } as PRDItem,
    ]);
    expect(files.get("c9")).toBe(join(rexDir, "changes", "inbox", "fix-typo", "index.md"));
    expect(files.get("k9")).toBe(join(rexDir, "changes", "inbox", "fix-typo", "spell-check.md"));
    expect(existsSync(files.get("k9")!)).toBe(true);
  });
});
