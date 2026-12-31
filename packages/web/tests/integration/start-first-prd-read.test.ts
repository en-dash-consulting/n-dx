/**
 * The first `/api/rex/prd` read after `ndx start` answers 200 with the PRD,
 * with no `.rex/.cache/prd.json` on disk beforehand.
 *
 * A folder tree (v1 or v2) has no `prd.md` or `prd.json` for `loadPRDSync` to
 * fall back to, so a request that beat the boot cache write answered 404 "No
 * PRD data found". Boots the compiled `startServer` in a child and fetches
 * immediately, the way start-v2-stray-legacy-prd.test.ts does.
 *
 * The same holds for a linked worktree: the registry creates its workspace on
 * the first request that names it, and that request must not reach
 * `loadPRDSync` before the worktree's cache has been written.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertFreshServerBuild } from "../helpers/built-server-guard.js";
import { removeTempDir } from "../helpers/temp-dir.js";
import { RM_RETRY } from "../../../../tests/temp-dir.mjs";

const WEB_PKG = resolve(fileURLToPath(import.meta.url), "../../..");
const SERVER_ENTRY_URL = pathToFileURL(join(WEB_PKG, "dist/server/start.js")).href;
const V2_FIXTURE = resolve(WEB_PKG, "../rex/tests/fixtures/v2-tree");

interface Item { title: string; children?: Item[] }
const flatten = (items: Item[]): string[] => items.flatMap((i) => [i.title, ...flatten(i.children ?? [])]);

/**
 * Boot the server and report the first answer /api/rex/prd gives. It polls the
 * port while `startServer` is still pending, because `startServer` resolves
 * only after boot work finishes: a fetch made after it resolves cannot see a
 * request that beat the cache write.
 */
function driverScript(projectDir: string): string {
  return `
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { startServer } from ${JSON.stringify(SERVER_ENTRY_URL)};

const cache = join(${JSON.stringify(projectDir)}, ".rex", ".cache", "prd.json");
const cacheBefore = existsSync(cache);
const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});
const started = startServer(${JSON.stringify(projectDir)}, port, {});
let res;
while (!res) {
  try {
    res = await fetch(\`http://127.0.0.1:\${port}/api/rex/prd\`);
  } catch {
    // not listening yet
  }
}
const body = await res.json();
const { port: boundPort } = await started;
console.log("NDX_RESULT=" + JSON.stringify({ status: res.status, body, cacheBefore, boundPort, port }));
process.exit(0);
`;
}

interface FirstRead {
  status: number;
  body: { items?: Item[] };
  cacheBefore: boolean;
  boundPort: number;
  port: number;
}

async function firstPrdRead(dir: string): Promise<FirstRead> {
  const scriptPath = join(dir, "driver.mjs");
  writeFileSync(scriptPath, driverScript(dir), "utf-8");
  const { stdout, exitCode } = await new Promise<{ stdout: string; exitCode: number }>((done) => {
    execFile(process.execPath, [scriptPath], { cwd: WEB_PKG, timeout: 60_000 }, (err, out) => {
      done({ stdout: out ?? "", exitCode: err && typeof err.code === "number" ? err.code : 0 });
    });
  });
  expect(exitCode, `server exited non-zero:\n${stdout}`).toBe(0);
  const match = /NDX_RESULT=(.+)/.exec(stdout);
  expect(match, stdout).not.toBeNull();
  const result = JSON.parse(match![1]) as FirstRead;
  // The server took the port the driver polled, so the first answer is its.
  expect(result.boundPort).toBe(result.port);
  return result;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

/**
 * Boot on `repo`, wait until the registry lists `key` (it refreshes the
 * worktree list in the background), then make the first request that names
 * that worktree. The result travels by file: see workspace-slot-dispatch.test.ts
 * for why stdout is not safe on Windows once the server's watchers are live.
 */
function worktreeDriverScript(repo: string, linked: string, key: string, resultPath: string): string {
  return `
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from ${JSON.stringify(SERVER_ENTRY_URL)};

const emit = (value) => writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify(value));
const { port } = await startServer(${JSON.stringify(repo)}, 0, {});
const base = "http://127.0.0.1:" + port;
const key = ${JSON.stringify(key)};
// No deadline of its own: the test's execFile timeout ends a driver that
// never sees the worktree, and the missing result file reports it.
for (;;) {
  const list = await (await fetch(base + "/api/workspaces")).json();
  const entry = list.workspaces.find((w) => w.key === key);
  if (entry) {
    if (entry.active) { emit({ error: "workspace was created before the first request", list }); process.exit(0); }
    break;
  }
  await new Promise((r) => setTimeout(r, 100));
}
const cacheBefore = existsSync(join(${JSON.stringify(linked)}, ".rex", ".cache", "prd.json"));
const res = await fetch(base + "/api/rex/prd", { headers: { "x-ndx-workspace": key } });
emit({ status: res.status, body: await res.json(), cacheBefore });
process.exit(0);
`;
}

describe("first /api/rex/prd read after start, no boot cache on disk", () => {
  beforeAll(() => {
    assertFreshServerBuild();
  });

  it("answers 200 on a v1 folder tree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-first-read-v1-"));
    try {
      mkdirSync(join(dir, ".sourcevision"), { recursive: true });
      mkdirSync(join(dir, ".rex"), { recursive: true });
      // start migrates a legacy prd.json into .rex/prd_tree/ before serving.
      writeFileSync(
        join(dir, ".rex", "prd.json"),
        JSON.stringify({
          schema: "rex/v1",
          title: "v1",
          items: [{ id: "e0000000-0000-4000-8000-000000000001", title: "First epic", level: "epic", status: "pending" }],
        }),
      );
      const result = await firstPrdRead(dir);

      expect(result.cacheBefore).toBe(false);
      expect(result.status).toBe(200);
      expect(flatten(result.body.items ?? [])).toContain("First epic");
    } finally {
      await removeTempDir(dir);
    }
  }, 90_000);

  it("answers 200 on a v2 tree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-first-read-v2-"));
    try {
      mkdirSync(join(dir, ".sourcevision"), { recursive: true });
      cpSync(V2_FIXTURE, join(dir, ".rex"), { recursive: true });
      expect(existsSync(join(dir, ".rex", ".cache"))).toBe(false);
      const result = await firstPrdRead(dir);

      expect(result.cacheBefore).toBe(false);
      expect(result.status).toBe(200);
      expect((result.body.items ?? []).length).toBeGreaterThan(0);
    } finally {
      await removeTempDir(dir);
    }
  }, 90_000);

  it("answers 200 on a linked worktree's v2 tree, the first request creating its workspace", async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-first-read-wt-")));
    try {
      const repo = join(root, "app");
      mkdirSync(join(repo, ".sourcevision"), { recursive: true });
      cpSync(V2_FIXTURE, join(repo, ".rex"), { recursive: true });
      git(repo, "init", "--quiet", "--initial-branch=main");
      git(repo, "add", "-A");
      git(repo, "commit", "--quiet", "-m", "init");
      const linked = join(root, "app-feature");
      git(repo, "worktree", "add", "--quiet", "-b", "feature", linked);
      rmSync(join(linked, ".rex", ".cache"), { ...RM_RETRY, recursive: true, force: true });

      const resultPath = join(root, "result.json");
      const scriptPath = join(root, "driver.mjs");
      writeFileSync(scriptPath, worktreeDriverScript(repo, linked, "app-feature", resultPath), "utf-8");
      await new Promise<void>((done) => {
        execFile(process.execPath, [scriptPath], { cwd: WEB_PKG, timeout: 60_000 }, () => done());
      });
      expect(existsSync(resultPath), "the driver wrote no result").toBe(true);
      const result = JSON.parse(readFileSync(resultPath, "utf-8")) as FirstRead & { error?: string };

      expect(result.error).toBeUndefined();
      expect(result.cacheBefore).toBe(false);
      expect(result.status).toBe(200);
      expect((result.body.items ?? []).length).toBeGreaterThan(0);
    } finally {
      await removeTempDir(root);
    }
  }, 90_000);
});
