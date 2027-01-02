/**
 * A project with a real repository, a real plan and hench's real save points,
 * whose builds are done by a stand-in: a small program in the place of `ndx`
 * that answers `--resolve`, and otherwise records a run and does what
 * {@link BuildProject.says} was told for the step.
 *
 * Used by the tests of the desktop app's builds. rex and hench have to be built.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { vi } from "vitest";
import { registryPath, resolveHubHome, startHub, type HubHandle } from "../../src/hub/index.js";
import type { ActReply, AppNode, AppState } from "../../src/shared/index.js";
import { dropAppGroups } from "../../src/server/app/app-groups.js";
import { resetBuildStarts } from "../../src/server/app/build-start.js";
import { takeUpBuilds } from "../../src/server/app/build-recover.js";
import { buildOf, putBuild, resetBuildStore } from "../../src/server/app/build-store.js";
import { handleAppActRoute } from "../../src/server/app/routes-app-act.js";
import { handleAppStateRoute } from "../../src/server/app/routes-app-state.js";
import { loadPrdModel, withPrdModelTransaction } from "../../src/server/rex-gateway.js";
import { handleHenchRoute, resetHenchRouteStateForTests, shutdownActiveExecutions } from "../../src/server/routes-hench.js";
import type { RuleNode, V2Tree } from "../../src/server/rex-gateway.js";
import { refreshPRDCache } from "../../src/server/start.js";
import type { ServerContext } from "../../src/server/types.js";
import { copyRequestRepo, type RequestRepo } from "../../../hench/tests/helpers/request-repo.js";
import { startRouteTestServer, type RouteTestServer } from "./server-route-test-support.js";

const dist = (path: string): string => pathToFileURL(resolve(import.meta.dirname, "../../..", path)).href;

/** What the stand-in does with one step, in this order. */
export interface StepWork {
  /** After its copy of the person's files and before it recorded or wrote anything, it waits for this ({@link BuildProject.goOn}). */
  waitsFor?: string;
  /** Files it writes. */
  writes?: Record<string, string>;
  /** It stages these as they are in the folder now, whoever had something else staged. */
  stages?: string[];
  /** Of what is in the folder now, it commits these: an AI may, long before its step is finished. */
  saves?: string[];
  /** Files it writes after that. */
  leaves?: Record<string, string>;
  /** The AI's last words, on the run's record. */
  says?: string;
  /** It prints this before it recorded anything, and ends. */
  refuses?: string;
  /**
   * "done" finishes and saves the step, "fails" ends without, and "waits" goes
   * on until it is stopped. "cut" is killed after it finished the step and
   * before it saved it: what it wrote is staged then.
   */
  then: "done" | "fails" | "waits" | "cut";
  /** It also starts an AI that goes on writing this file, whatever becomes of the build. */
  ai?: string;
}

interface Told {
  resolve: { refusals?: unknown[]; warnings?: unknown[]; vendor?: string };
  /** The project's own `rex.applyOn`, which a finished step is completed under. */
  applyOn?: "complete" | "review" | "release";
  steps: Record<string, StepWork>;
}

const STAND_IN = `
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { completeWork, withPrdModelTransaction } from "REX";
import { beginKeepUnsaved } from "HENCH/agent/lifecycle/keep-unsaved-start.js";
import { keepUnsavedStart } from "HENCH/process/unsaved-start.js";

const args = process.argv.slice(2), here = import.meta.dirname, dir = args.at(-1);
const told = JSON.parse(readFileSync(join(here, "told.json"), "utf-8"));
const step = args.find((a) => a.startsWith("--task=")).slice("--task=".length);
appendFileSync(join(here, "calls.jsonl"), JSON.stringify(args) + "\\n");
const put = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
// A test that failed after it "restarted" the server has nobody left to end its builds.
setInterval(() => { if (!existsSync(here)) process.exit(1); }, 200).unref();
if (args.includes("--resolve")) {
  const { refusals = [], warnings = [], vendor = "claude" } = told.resolve;
  console.log(JSON.stringify({ task: { id: step }, refusals, warnings, resolved: { vendor: { value: vendor } } }));
  process.exit(0);
}
const work = told.steps[step] ?? { then: "done" };
if (work.refuses) { console.error(work.refuses); process.exit(1); }
const unsaved = args.includes("--keep-unsaved") ? await beginKeepUnsaved(dir) : undefined;
while (work.waitsFor && !existsSync(join(here, work.waitsFor))) await new Promise((resolve) => setTimeout(resolve, 20));
// The copy has the name of the run it was made for.
const id = keepUnsavedStart(dir)?.runId ?? randomUUID(), startedAt = new Date().toISOString();
const record = (more) => put(".hench/runs/" + id + ".json", JSON.stringify({
  id, taskId: step, taskTitle: "T", startedAt, lastActivityAt: new Date().toISOString(), host: hostname(), pid: process.pid,
  vendor: "claude", model: "m", turns: 1, toolCalls: [], tokenUsage: { input: 1, output: 1 }, ...more,
}));
for (const [path, text] of Object.entries(work.writes ?? {})) put(path, text);
if (work.stages) execFileSync("git", ["add", "--", ...work.stages], { cwd: dir });
if (work.saves) {
  execFileSync("git", ["add", "-A", "--", ...work.saves], { cwd: dir });
  execFileSync("git", ["commit", "-qm", "half of " + step, "--", ...work.saves], { cwd: dir });
}
for (const [path, text] of Object.entries(work.leaves ?? {})) put(path, text);
let vendorPid;
if (work.ai) {
  const ai = spawn(process.execPath, ["-e", "setInterval(() => require('fs').writeFileSync(process.argv[1], String(Date.now())), 20)", join(dir, work.ai)],
    { detached: true, stdio: "ignore" });
  ai.unref();
  vendorPid = ai.pid;
}
const edits = [work.writes, work.leaves].flatMap((files) => Object.keys(files ?? {}));
put(".hench/runs/" + id + ".events.jsonl", edits.map((detail) =>
  JSON.stringify({ kind: "file_edited", at: startedAt, summary: "Edited", detail }) + "\\n").join(""));
record({ status: "running", ...(vendorPid ? { vendorPid } : {}) });
if (work.then === "waits") {
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (work.then === "done" || work.then === "cut") {
  await withPrdModelTransaction(join(dir, ".rex"), ({ tree }) => (
    { tree: completeWork(tree, step, { applyOn: told.applyOn ?? "complete", now: new Date() }).tree, result: null }
  ));
  const files = [...Object.keys(work.writes ?? {}), ".rex/changes", ".rex/product"];
  execFileSync("git", ["add", "-A", "--", ...files], { cwd: dir });
  if (work.then === "cut") {
    put(".hench-commit-msg.txt", "feat: " + step + "\\n\\nN-DX-Item: " + step + "\\nCo-Authored-By: A <a@example.com>\\n");
    process.kill(process.pid, "SIGKILL");
    await new Promise(() => {});
  }
  execFileSync("git", ["commit", "-qm", "step " + step, "--", ...files], { cwd: dir });
}
// hench ends a run like that when a file that was unsaved before it is not as it was.
const touched = (unsaved?.unsavedBefore ?? []).map((f) => f.path).filter((path) => work.then === "fails" && edits.includes(path));
record({
  status: work.then === "done" ? "completed" : "failed", finishedAt: new Date().toISOString(),
  ...(work.says ? { summary: work.says } : {}),
  ...(touched.length > 0 || work.says ? { unsavedBefore: unsaved?.unsavedBefore } : {}),
  ...(touched.length > 0 ? { unsavedTouched: touched } : {}),
});
process.exit(work.then === "done" ? 0 : 1);
`;

export class BuildProject {
  readonly repo: RequestRepo = copyRequestRepo();
  readonly ctx: ServerContext;
  private readonly away = mkdtempSync(join(tmpdir(), "build-stand-in-"));
  private readonly told: Told = { resolve: {}, steps: {} };
  private served!: RouteTestServer;
  private other?: RouteTestServer;
  private hub?: HubHandle;
  private base?: string;
  /** What a hub in front of the server would add to each request. */
  headers: Record<string, string> = {};

  private constructor() {
    const { dir } = this.repo;
    this.ctx = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
  }

  static async start(): Promise<BuildProject> {
    const project = new BuildProject();
    const script = join(project.away, "ndx.mjs");
    writeFileSync(script, STAND_IN.replace("REX", dist("rex/dist/public.js"))
      .replaceAll("HENCH", dist("hench/dist")));
    project.says({});
    vi.stubEnv("NDX_CLI_PATH", script);
    resetHenchRouteStateForTests();
    resetBuildStarts();
    resetBuildStore();
    await project.serve();
    return project;
  }

  private async serve(): Promise<void> {
    await refreshPRDCache(this.ctx.rexDir);
    this.served = await startRouteTestServer((req, res) => this.handle(req, res));
  }

  /**
   * Put a real hub in front of the project, with room for one build on this
   * computer. `full` is another project's build that takes it, until `makeRoom`.
   */
  async behindHub({ full }: { full: boolean }): Promise<{ hub: string; makeRoom(): void }> {
    let others = full ? 1 : 0;
    this.other = await startRouteTestServer((req, res) => {
      const url = req.url!.split("?")[0];
      if (url === "/api/status") res.end(JSON.stringify({ projectDir: this.away }));
      else if (url === "/api/hench/execute/status") {
        res.end(JSON.stringify({ executions: others > 0 ? [{ taskId: "another", status: "running" }] : [] }));
      } else return false;
      return true;
    });
    const home = resolveHubHome();
    mkdirSync(home, { recursive: true });
    const record = (id: string, dir: string, port: number) =>
      ({ id, name: id, repoRoot: dir, worktrees: [dir], port, pid: process.pid, lastSeen: new Date().toISOString() });
    writeFileSync(registryPath(home), JSON.stringify({ version: 1, projects: {
      shop: record("shop", this.ctx.projectDir, this.served.port), other: record("other", this.away, this.other.port),
    } }));
    this.hub = await startHub({
      port: 0, homeDir: home, healthIntervalMs: 60_000, limits: { maxSessions: 1, memoryFloorBytes: 1 }, drainIntervalMs: 50,
      freeMemory: () => 8 * 1024 ** 3, totalMemory: () => 16 * 1024 ** 3,
    });
    const hub = `http://127.0.0.1:${this.hub.port}`;
    this.base = `${hub}/p/shop`;
    return { hub, makeRoom: () => { others = 0; } };
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (req.url === "/api/status") {
      res.end(JSON.stringify({ projectDir: this.ctx.projectDir }));
      return true;
    }
    return await handleAppStateRoute(req, res, this.ctx) || await handleAppActRoute(req, res, this.ctx)
      || await handleHenchRoute(req, res, this.ctx);
  }

  get url(): string {
    return this.base ?? this.served.baseUrl;
  }

  async stop(): Promise<void> {
    await this.hub?.close({ stopChildren: false });
    await this.other?.close();
    await shutdownActiveExecutions(500);
    await this.served.close();
    dropAppGroups(this.ctx);
    vi.unstubAllEnvs();
    for (const dir of [this.repo.root, this.away]) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }

  /** As a server that was just started: nothing in memory. */
  forget(): void {
    resetBuildStore();
    resetBuildStarts();
    dropAppGroups(this.ctx);
  }

  /** As the next server, after one that was killed: its builds go on without it. */
  async restart(request: string): Promise<void> {
    putBuild(this.ctx, { ...buildOf(this.ctx, request)!, server: "an earlier one" });
    resetHenchRouteStateForTests();
    this.forget();
    await takeUpBuilds(this.ctx);
  }

  /** What the stand-in answers `--resolve` with, how it completes a step, and what it does with each. */
  says({ resolve: answer, applyOn, steps }: Partial<Told>): void {
    if (answer) this.told.resolve = answer;
    if (applyOn) this.told.applyOn = applyOn;
    Object.assign(this.told.steps, steps);
    writeFileSync(join(this.away, "told.json"), JSON.stringify(this.told));
  }

  /** Let a step go on that `waitsFor` this. */
  goOn(name: string): void {
    writeFileSync(join(this.away, name), "");
  }

  /** The runs a copy of the person's files is kept for. */
  copies(): string[] {
    const kept = this.repo.at(".git/ndx/unsaved");
    return existsSync(kept) ? readdirSync(kept).filter((name) => !name.startsWith(".")) : [];
  }

  /** The arguments of every build that was started, without those of `--resolve`. */
  started(): string[][] {
    try {
      return readFileSync(join(this.away, "calls.jsonl"), "utf-8").trim().split("\n").map((line) => JSON.parse(line) as string[])
        .filter((args) => !args.includes("--resolve"));
    } catch {
      // Nothing was called yet.
      return [];
    }
  }
  startedSteps = (): string[] => this.started().map((args) => args.find((a) => a.startsWith("--task="))!.slice("--task=".length));

  /** The steps that were started, once there are `count`: a process writes that down a moment after its start is answered. */
  async haveStarted(count: number): Promise<string[]> {
    return vi.waitFor(() => {
      const steps = this.startedSteps();
      if (steps.length < count) throw new Error(`Only ${steps.length} of ${count} started`);
      return steps;
    }, { timeout: 25_000, interval: 50 });
  }

  async act(name: string, args: unknown): Promise<ActReply> {
    const res = await fetch(`${this.url}/api/app/act/${name}`, { method: "POST", body: JSON.stringify(args), headers: this.headers });
    return await res.json() as ActReply;
  }

  /** What the pages read. The watcher of the plan isn't started here, so what a build wrote is known only because the server looked. */
  async state(headers = this.headers): Promise<AppState> {
    return await (await fetch(`${this.url}/api/app/state`, { headers })).json() as AppState;
  }
  request = async (id: string): Promise<AppNode> => (await this.state()).nodes.find((n) => n.id === id)!;

  /** The request once it is as `is` says. */
  async until(id: string, is: (request: AppNode) => boolean): Promise<AppNode> {
    return vi.waitFor(async () => {
      const now = await this.request(id);
      if (!is(now)) throw new Error(`Not yet: ${JSON.stringify(now)}`);
      return now;
    }, { timeout: 25_000, interval: 100 });
  }

  /** Save a request with these steps in the plan and in git. Its id, and the ids of its steps in order. */
  async ask(label: string, steps: string[] = ["First", "Second"]): Promise<{ id: string; steps: string[] }> {
    const reply = await this.act("save", { said: label, draft: { label, plain: `${label}.`, done: ["It works"], plan: steps, fix: false } });
    if (!reply.ok || !reply.id) throw new Error(JSON.stringify(reply));
    const id = reply.id;
    let ids: string[] = [];
    await this.edit((changes) => {
      const change = changes.find((c) => c.id === id)! as RuleNode & { needsPlacement?: boolean };
      delete change.needsPlacement;
      Object.assign(change, { touches: ["a0000000-0000-4000-8000-000000000002"] });
      ids = steps.map((title) => change.children!.find((s) => s.title === title)!.id);
    });
    // As setting a project up does it.
    this.repo.put(".gitignore", "secret.env\n.hench/\nclaude_commands.log*\n.rex/.cache/\n.rex/execution-log.jsonl\n");
    this.repo.commit(`plan ${label}`, ".rex/changes", ".rex/product", ".gitignore");
    return { id, steps: ids };
  }

  /** The plan as its files hold it. */
  async plan(): Promise<V2Tree> {
    return (await loadPrdModel(this.ctx.rexDir)).tree;
  }

  /** Edit the plan as somebody else would. */
  async edit(change: (changes: RuleNode[]) => void): Promise<void> {
    await withPrdModelTransaction(this.ctx.rexDir, ({ tree }) => {
      const next = structuredClone(tree);
      change(next.changes);
      return { tree: next, result: null };
    });
    await refreshPRDCache(this.ctx.rexDir);
  }

  /** The files of n-dx's own settings, with their text. */
  settings(): Record<string, string> {
    const found: Record<string, string> = {};
    for (const name of [".n-dx.json", ".n-dx.local.json", ".hench/config.json", ".rex/config.json"]) {
      if (this.repo.has(name)) found[name] = this.repo.read(name);
    }
    return found;
  }

  runRecords(): Array<Record<string, unknown>> {
    const runs = this.repo.at(".hench/runs");
    mkdirSync(runs, { recursive: true });
    return readdirSync(runs).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(runs, n), "utf-8")) as Record<string, unknown>);
  }
}
