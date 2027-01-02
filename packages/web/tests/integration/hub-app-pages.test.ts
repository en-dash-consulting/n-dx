/**
 * The desktop app's pages through a real hub and a real project server, both
 * holding the per-user token: the page and its files are served to a browser
 * that is not signed in yet, under `/p/<id>/` and `/p/<id>/w/<key>/`, and the
 * project's own answers still are not.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startHub, type HubHandle } from "../../src/hub/index.js";
import { assertFreshServerBuild } from "../helpers/built-server-guard.js";
import { removeTempDir } from "../helpers/temp-dir.js";

const NDX_BIN = join(resolve(fileURLToPath(import.meta.url), "../../.."), "dist/cli/index.js");

let home: string;
let root: string;
let hub: HubHandle;
let childPort: number;

function git(cwd: string, ...args: string[]): void {
  const as = ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"];
  execFileSync("git", [...as, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
}

beforeAll(async () => {
  assertFreshServerBuild();
  home = mkdtempSync(join(tmpdir(), "ndx-hub-app-home-"));
  root = realpathSync(mkdtempSync(join(tmpdir(), "ndx-hub-app-")));
  const repo = join(root, "one");
  git(root, "init", "--quiet", "--initial-branch=main", repo);
  writeFileSync(join(repo, "README.md"), "one\n");
  git(repo, "add", "-A");
  git(repo, "commit", "--quiet", "-m", "init");
  git(repo, "worktree", "add", "--quiet", "-b", "feature", join(root, "two"));

  const tokenFile = join(home, "auth.token");
  hub = await startHub({
    port: 0, selfBin: NDX_BIN, homeDir: home, tokenFile, healthIntervalMs: 60_000,
    supervisor: { portFileTimeoutMs: 30_000, stopGraceMs: 3_000 },
  });
  const res = await fetch(`http://127.0.0.1:${hub.port}/api/hub/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Ndx-Token": readFileSync(tokenFile, "utf-8").trim() },
    body: JSON.stringify({ id: "one", repoRoot: repo, ndxBin: NDX_BIN }),
  });
  childPort = (await res.json()).project.status.port;
}, 60_000);

afterAll(async () => {
  await hub?.close({ stopChildren: true });
  for (const dir of [home, root]) await removeTempDir(dir);
}, 30_000);

describe("the desktop pages, with no credential", () => {
  it("answer from the project server and through the hub, and every file they name is found", async () => {
    const own = `http://127.0.0.1:${childPort}`, through = `http://127.0.0.1:${hub.port}/p/one`;
    for (const base of [own, `${own}/w/two`, through, `${through}/w/two`]) {
      for (const path of ["/app/", "/app/anything", "/app/result/a-1"]) {
        const address = base + path, res = await fetch(address), html = await res.text();
        expect(res.status, address).toBe(200);
        expect(html, address).toContain('<div id="root">');
        expect(html, address).toContain("ndxAuth");
        const files = [...html.matchAll(/(?:src|href)="([^"]*assets\/[^"]*)"/g)].map((m) => m[1]!);
        expect(files.length, address).toBeGreaterThan(1);
        for (const file of files) {
          const got = await fetch(new URL(file, address));
          expect(got.status, `${file} from ${address}`).toBe(200);
          expect(got.headers.get("cache-control")).toContain("immutable");
          await got.arrayBuffer();
        }
      }
      expect((await fetch(`${base}/app`)).url, base).toBe(`${base}/app/`);
      expect((await fetch(`${base}/api/status`)).status, base).toBe(401);
    }
  }, 60_000);
});
