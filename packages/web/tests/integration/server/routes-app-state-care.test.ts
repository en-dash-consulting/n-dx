/**
 * `GET /api/app/state` with the code, the AIs and this computer in it: each is
 * read on its own, and one that cannot be read is a gap.
 *
 * @see src/server/app/care-groups.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AppState } from "../../../src/shared/index.js";
import type { ServerContext } from "../../../src/server/types.js";
import { dropAppGroups } from "../../../src/server/app/app-groups.js";
import { handleAppStateRoute } from "../../../src/server/app/routes-app-state.js";
import { refreshPRDCache } from "../../../src/server/start.js";
import { removeTestDir, startRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

vi.mock("../../../src/server/rex-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveActor: vi.fn(async () => "Ann Lee <ann@shop.io>"),
}));

const FIXTURE = resolve(__dirname, "../../../../rex/tests/fixtures/v2-tree");

let dir: string;
let home: string;
let ctx: ServerContext;
let started: RouteTestServer;

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "app-state-care-")));
  home = mkdtempSync(join(tmpdir(), "app-state-home-"));
  vi.stubEnv("CODEX_HOME", join(home, "codex"));
  vi.stubEnv("N_DX_HOME", join(home, "ndx"));
  cpSync(FIXTURE, join(dir, ".rex"), { recursive: true });
  mkdirSync(join(dir, ".sourcevision"));
  await refreshPRDCache(join(dir, ".rex"));
  ctx = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false, port: 54082 };
  started = await startRouteTestServer((req, res) => handleAppStateRoute(req, res, ctx));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await started.close();
  dropAppGroups(ctx);
  await removeTestDir(dir);
  await removeTestDir(home);
});

const get = (headers: Record<string, string> = {}) => fetch(`${started.baseUrl}/api/app/state`, { headers });
const answer = async (): Promise<AppState> => {
  const res = await get();
  expect(res.status).toBe(200);
  return (await res.json()) as AppState;
};
const said = (state: AppState, about: string): string[] => state.gaps.filter((g) => g.about === about).map((g) => g.said);
const nodes = (state: AppState, kind: string) => state.nodes.filter((n) => n.kind === kind);

const zones = (count = 3): string => JSON.stringify({
  zones: [{ id: "pay", name: "Payments", description: "", files: Array.from({ length: count }, (_, i) => `src/pay/${i}.ts`), entryPoints: [], cohesion: 1, coupling: 0 }],
  crossings: [], unzoned: [], findings: [],
});
const useAnalysis = (text = zones()): void => writeFileSync(join(ctx.svDir, "zones.json"), text);

function useCodex(resets: number, used = 2, name = "a"): void {
  const day = join(home, "codex", "sessions", "2026", "12", "31");
  mkdirSync(day, { recursive: true });
  writeFileSync(join(day, `rollout-${name}.jsonl`), `${JSON.stringify({
    timestamp: new Date().toISOString(), type: "event_msg",
    payload: { type: "token_count", rate_limits: { primary: { used_percent: used, window_minutes: 10_080, resets_at: resets / 1000 }, secondary: null } },
  })}\n`);
}

describe("GET /api/app/state with the code, the AIs and this computer", () => {
  it("sends everything else with a gap for code that was not analyzed", async () => {
    const state = await answer();
    expect(said(state, "code")).toEqual(["This project's code has not been analyzed yet."]);
    expect(nodes(state, "code")).toEqual([]);
    expect(nodes(state, "request")).toHaveLength(1);
    expect(nodes(state, "assistant").map((n) => n.id)).toEqual(["claude", "codex"]);
    expect(nodes(state, "running")).toMatchObject([{ id: "running:server", port: "54082" }]);
    expect(said(state, "usage")).toHaveLength(2);
    expect(said(state, "computer")).toEqual([]);

    useAnalysis();
    expect(nodes(await answer(), "code")).toMatchObject([{ label: "Payments", files: 3 }]);
  });

  it("sends a recorded share, no money, no use and nothing to limit it with", async () => {
    useAnalysis();
    const resets = Math.floor(Date.now() / 1000) * 1000 + 3_600_000;
    useCodex(resets, 41);
    const state = await answer();
    expect(nodes(state, "assistant")[1]).toMatchObject({ used: 0.41, usedAt: expect.any(String), resets: new Date(resets).toISOString() });
    expect(nodes(state, "assistant")[0]).not.toHaveProperty("used");
    expect(said(state, "usage")).toEqual(["How much of your Claude plan is used is not known."]);
    expect(nodes(state, "use")).toEqual([]);
    expect(state.can).not.toContain("limit-week");
    expect(JSON.stringify(state)).not.toMatch(/\$|usd|dollar|cost/i);
  });

  it("sends the newest share a run recorded of Claude's week, until that week ends", async () => {
    const resets = Math.floor(Date.now() / 1000) * 1000 + 3_600_000;
    const useRun = (id: string, used: number, ago: number): string => {
      const recordedAt = new Date(Date.now() - ago).toISOString();
      mkdirSync(join(dir, ".hench", "runs"), { recursive: true });
      writeFileSync(join(dir, ".hench", "runs", `${id}.json`), JSON.stringify({
        id, taskId: "t", status: "completed", vendor: "claude", startedAt: recordedAt, finishedAt: recordedAt,
        planUsage: [{ window: "week", used, resetsAt: new Date(resets).toISOString(), recordedAt }],
      }));
      return recordedAt;
    };
    const usedAt = useRun("a", 0.5, 1_000);
    useRun("b", 0.3, 60_000);
    const state = await answer();
    expect(nodes(state, "assistant")[0]).toMatchObject({
      used: 0.5, usedAt, resets: new Date(resets).toISOString(), began: new Date(resets - 7 * 24 * 3_600_000).toISOString(),
    });
    expect(said(state, "usage").filter((s) => s.includes("Claude"))).toEqual([]);

    const newer = useRun("c", 0.6, 0);
    expect(nodes(await answer(), "assistant")[0]).toMatchObject({ used: 0.6, usedAt: newer });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(resets);
    const after = await answer();
    for (const field of ["used", "usedAt", "resets", "began"]) expect(nodes(after, "assistant")[0]).not.toHaveProperty(field);
    expect(said(after, "usage")).toContain("Claude has not said how much of its plan is used since its week started again.");
  });

  it("says which AI builds the project and which built each run, and never points at a record it did not send", async () => {
    const task = nodes(await answer(), "step")[0]!.id;
    const useRun = (id: string, more: Record<string, unknown>): void => {
      mkdirSync(join(dir, ".hench", "runs"), { recursive: true });
      const at = new Date().toISOString();
      writeFileSync(join(dir, ".hench", "runs", `${id}.json`), JSON.stringify({ id, taskId: task, status: "completed", startedAt: at, finishedAt: at, ...more }));
    };
    const byAi = (state: AppState) => state.edges.filter((e) => e.kind === "builds-with" || e.kind === "run-by");
    const sent = (state: AppState) => new Set(state.nodes.map((n) => n.id));
    writeFileSync(join(dir, ".n-dx.json"), '{"llm":{"vendor":"codex"}}');
    useRun("r1", { vendor: "claude" });
    useRun("r2", { vendor: "codex", status: "running", finishedAt: undefined, host: hostname(), pid: process.pid });
    useRun("no-ai", {});
    useRun("another-ai", { vendor: "google" });
    useRun("not-in-the-plan", { taskId: "t", vendor: "claude" });

    const state = await answer();
    expect(byAi(state)).toHaveLength(3);
    expect(byAi(state)).toEqual(expect.arrayContaining([
      { kind: "builds-with", from: "project", to: "codex" },
      { kind: "run-by", from: "r1", to: "claude" },
      { kind: "run-by", from: "r2", to: "codex" },
    ]));
    expect(nodes(state, "run")).toHaveLength(4);
    for (const { from, to } of state.edges) expect([from, to].filter((id) => !sent(state).has(id))).toEqual([]);

    writeFileSync(join(dir, ".n-dx.json"), '{"llm":{"vendor":"google"}}');
    expect(byAi(await answer()).map((e) => e.kind)).toEqual(["run-by", "run-by"]);
  });

  it("answers 304 for an unchanged project and parses nothing to do it", async () => {
    useAnalysis();
    useCodex(Date.now() + 3_600_000);
    const etag = (await get()).headers.get("etag")!;
    const parse = vi.spyOn(JSON, "parse");
    for (let i = 0; i < 3; i++) expect((await get({ "If-None-Match": etag })).status).toBe(304);
    expect(parse).not.toHaveBeenCalled();
  });

  it("drops a share when its week ends while the server runs, and changes once", async () => {
    const resets = Math.floor(Date.now() / 1000) * 1000 + 20_000;
    useCodex(resets);
    const before = await answer();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(resets - 1);
    expect((await answer()).version).toBe(before.version);
    vi.setSystemTime(resets);
    const after = await answer();
    expect(after.version).not.toBe(before.version);
    for (const field of ["used", "usedAt", "resets", "began"]) expect(nodes(after, "assistant")[1]).not.toHaveProperty(field);
    expect(said(after, "usage")[1]).toMatch(/^Codex has not said how much of its plan is used since its week started again/);
    vi.setSystemTime(resets + 9_000);
    expect((await answer()).version).toBe(after.version);
  });

  it("turns what cannot be read into gaps, and says no more once it can be", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    useAnalysis("{");
    mkdirSync(join(home, "ndx"));
    writeFileSync(join(home, "ndx", "hub.json"), "{");
    mkdirSync(join(home, "codex"));
    // A file where a folder should be fails for every user, root included.
    writeFileSync(join(home, "codex", "sessions"), "");
    const state = await answer();
    expect(said(state, "code")).toEqual(["What is known about the code could not be read."]);
    expect(said(state, "computer")).toEqual(["What n-dx is running on this computer could not all be read."]);
    expect(said(state, "usage")).toContain("How much of your Codex plan is used could not be read.");
    expect(nodes(state, "request")).toHaveLength(1);

    useAnalysis();
    writeFileSync(join(home, "ndx", "hub.json"), '{"projects":{}}');
    const read = await answer();
    expect(nodes(read, "code")).toHaveLength(1);
    expect(said(read, "computer")).toEqual([]);

    // Damaged, it keeps what was read before and says so until it is whole again.
    useAnalysis('{"zones":[');
    const damaged = await answer();
    expect(nodes(damaged, "code")).toEqual(nodes(read, "code"));
    expect(damaged.version).not.toBe(read.version);
    for (const state of [damaged, await answer()]) {
      expect(said(state, "code")).toContain("What is known about the code could not be read again, so this is from before.");
    }
    useAnalysis();
    expect(said(await answer(), "code")).toEqual(said(read, "code"));
  });

  it.each(["{", "null", "[]", "{}"])("tells an analysis that is damaged, %s, from none", async (text) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(said(await answer(), "code")).toEqual(["This project's code has not been analyzed yet."]);
    useAnalysis(text);
    expect(said(await answer(), "code")).toEqual(["What is known about the code could not be read."]);
  });

  it.each([
    ['{"name":42}', true], ['{"name":"  "}', false], ['["shop"]', true], ["{", true],
    ['{"name":"shop","description":["x"]}', true], ['{"name":"shop"}', false],
  ])("answers with %s for a package.json, and says when it is damaged", async (text, damaged) => {
    writeFileSync(join(dir, "package.json"), text);
    const gap = "The file that names this project could not be read, so its name or summary may be missing.";
    for (const state of [await answer(), await answer()]) expect(said(state, "code").includes(gap)).toBe(damaged);
  });

  it("sees within a minute that an older session of Codex goes on", async () => {
    const resets = Math.floor(Date.now() / 1000) * 1000 + 3_600_000;
    for (const name of ["a", "b", "c", "d", "e"]) useCodex(resets, 5, name);
    utimesSync(join(home, "codex", "sessions", "2026", "12", "31", "rollout-a.jsonl"), new Date(0), new Date(0));
    expect(nodes(await answer(), "assistant")[1]!.used).toBe(0.05);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61_000);
    useCodex(resets, 60, "a");
    await vi.waitFor(async () => expect(nodes(await answer(), "assistant")[1]!.used).toBe(0.6), { timeout: 10_000, interval: 50 });
  });

  const git = (...args: string[]): string => execFileSync(
    "git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "-c", "commit.gpgsign=false", ...args],
    { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  function makeCopies(): void {
    git("init", "--quiet", "--initial-branch=main");
    git("commit", "--quiet", "--allow-empty", "-m", "start");
    for (const name of ["one", "two"]) git("worktree", "add", "--quiet", "-b", name, join(home, name));
    writeFileSync(join(home, "two", "new.txt"), "x");
  }
  const copiesAre = (rows: Array<[string, string[]]>) => vi.waitFor(async () => {
    expect(nodes(await answer(), "leftover").map((n) => [n.tier, n.examples])).toEqual(rows);
  }, { timeout: 10_000, interval: 50 });

  it("sends the project's other copies by whether they can go", async () => {
    makeCopies();
    await copiesAre([["your call", ["one"]], ["left alone", ["two"]]]);
    const state = await answer();
    expect(JSON.stringify(nodes(state, "leftover"))).not.toContain(home);
    expect(said(state, "computer")).toEqual([]);
    rmSync(join(home, "one"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }, 30_000);

  it("asks git again a minute after a copy was made and then every ten, and sees a build in one within a minute", async () => {
    makeCopies();
    vi.useFakeTimers({ toFake: ["Date"] });
    const from = Date.now();
    await copiesAre([["your call", ["one"]], ["left alone", ["two"]]]);
    // Git lists a new copy before all of its files are there.
    rmSync(join(home, "two", "new.txt"));
    vi.setSystemTime(from + 61_000);
    await copiesAre([["your call", ["one", "two"]]]);

    const runs = join(home, "two", ".hench", "runs");
    mkdirSync(runs, { recursive: true });
    writeFileSync(join(runs, "r1.json"), JSON.stringify({
      id: "r1", taskId: "t1", taskTitle: "Send a receipt", status: "running", pid: process.pid, startedAt: new Date(from).toISOString(),
      lastActivityAt: new Date(from).toISOString(),
    }));
    writeFileSync(join(home, "one", "new.txt"), "x");
    vi.setSystemTime(from + 122_000);
    await vi.waitFor(async () => {
      expect(nodes(await answer(), "running").map((n) => n.id)).toEqual(["running:server", "running:build-r1"]);
    }, { timeout: 10_000, interval: 50 });
    expect(nodes(await answer(), "leftover").map((n) => n.id)).toEqual(["leftover:saved", "leftover:in-use"]);

    vi.setSystemTime(from + 662_000);
    await vi.waitFor(async () => {
      expect(nodes(await answer(), "leftover").map((n) => n.id)).toEqual(["leftover:unsaved", "leftover:in-use"]);
    }, { timeout: 10_000, interval: 50 });

    git("worktree", "add", "--quiet", "-b", "three", join(home, "three"));
    await copiesAre([["your call", ["three"]], ["left alone", ["one"]], ["left alone", ["two"]]]);
  }, 30_000);

  it("misses no copy that is made or removed right after another", async () => {
    makeCopies();
    await copiesAre([["your call", ["one"]], ["left alone", ["two"]]]);
    git("worktree", "add", "--quiet", "-b", "three", join(home, "three"));
    await copiesAre([["your call", ["one", "three"]], ["left alone", ["two"]]]);
    git("worktree", "add", "--quiet", "-b", "four", join(home, "four"));
    await copiesAre([["your call", ["four", "one", "three"]], ["left alone", ["two"]]]);
    git("worktree", "remove", join(home, "three"));
    await copiesAre([["your call", ["four", "one"]], ["left alone", ["two"]]]);
  }, 30_000);

  it("stops telling of a copy whose folder somebody deleted", async () => {
    makeCopies();
    vi.useFakeTimers({ toFake: ["Date"] });
    const from = Date.now();
    await copiesAre([["your call", ["one"]], ["left alone", ["two"]]]);
    rmSync(join(home, "one"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    vi.setSystemTime(from + 61_000);
    await copiesAre([["left alone", ["two"]]]);
  }, 30_000);

  it("sees a new copy at once when git keeps its records outside the project", async () => {
    git("init", "--quiet", "--initial-branch=main", `--separate-git-dir=${join(home, "records")}`);
    git("commit", "--quiet", "--allow-empty", "-m", "start");
    await vi.waitFor(async () => expect(said(await answer(), "computer")).toEqual([]), { timeout: 10_000, interval: 50 });
    git("worktree", "add", "--quiet", "-b", "one", join(home, "one"));
    await copiesAre([["your call", ["one"]]]);
  }, 30_000);
});

it("the contract names a gap about a log", () => {
  expect(readFileSync(resolve(__dirname, "../../../src/shared/app-contract.ts"), "utf-8"))
    .toContain('about: "plan" | "runs" | "logs" | "usage" | "code" | "computer" | "history";');
});
