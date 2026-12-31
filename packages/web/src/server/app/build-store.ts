/**
 * The builds the desktop app asked for, one per request, for each project
 * folder: what is waiting, running or was stopped, the save point from before
 * its step, and what a person is told of it.
 *
 * Kept in the user's own n-dx folder and never in the project, so that a stopped
 * step can still be set aside after the server was restarted, and a build that
 * waits for its turn is still known as ours when the turn comes. Losing the
 * file loses that and nothing of the project.
 *
 * @module web/server/app/build-store
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveNdxHome } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import type { BuildRisk } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import type { ServerContext } from "../types.js";

/**
 * asked: sent, or about to be. waiting: in the hub's queue. starting: its save
 * point is being made. running, stopping. stopped: by the person, or because the
 * server ended. failed: it ended or was refused. done: only its kept files are left.
 */
export type BuildPhase = "asked" | "waiting" | "starting" | "running" | "stopping" | "stopped" | "failed" | "done";

/** The copy of a person's own files that a build changed. */
export interface KeptFiles {
  /** hench's id of the run it was made for. */
  run: string;
  /** Those that are not as they were. */
  files: string[];
  /** Those that were saved in the project while it was built, though they were unsaved before it. */
  saved?: string[];
  /** Files put back that the project has a newer version of. */
  newer: string[];
  /** It also holds what stood there when files were put back. */
  replaced: boolean;
}

export interface Build {
  request: string;
  /** The task that was sent: a step, or the request itself when it has none. */
  step: string;
  without: BuildRisk[];
  phase: BuildPhase;
  /** ISO 8601: when this step was asked for. */
  askedAt: string;
  /** Which server wrote it: one that is gone watches nothing anymore. */
  server: string;
  /** The hub's address for this project, `/p/<id>`; null without a hub. */
  prefix: string | null;
  /** The worktree's key there; null for the project's own folder. */
  workspace: string | null;
  /** The save point from before the step, the files in it, which are the person's, and the commit it was made at. */
  before?: { id: string; files: string[]; head?: string | null };
  startedAt?: string;
  /** The process it was started as, and when that was: it is there before any run is recorded. */
  child?: { pid: number; at: string };
  /** hench's own id of the newest run. */
  run?: string;
  /** Processes of the build that could not be ended. Nothing is set aside while one of them is there. */
  pids?: number[];
  /** When they were left. A process that started later only has the number of one of them. */
  leftAt?: string;
  /** What a person is told. */
  trouble?: string;
  troubleWhy?: string;
  /** What the step did is still in the folder, and trying again to set it aside can work. */
  stillInFolder?: true;
  /** It was tried, and only the person can change that it does not work: their own files are different now, for example. */
  cantSetAside?: true;
  /** What was saved in the project while the step was built, once it ended. Null when that is not known. */
  saved?: string[] | null;
  kept: KeptFiles[];
}

const BUSY: ReadonlySet<BuildPhase> = new Set(["asked", "waiting", "starting", "running", "stopping"]);

/** Something of it is going on or about to, so nothing else is built in this folder. */
export const isBusy = (build: Pick<Build, "phase">): boolean => BUSY.has(build.phase);

type Where = Pick<ServerContext, "projectDir">;

/** Longer than a finished build waits to be tried (`request-stage.ts`). */
const REMEMBERED_MS = 30 * 86_400_000;

export function buildsPath(projectDir: string): string {
  let real = projectDir;
  try {
    real = realpathSync.native(projectDir);
  } catch {
    // Deleted meanwhile: the path as it was given names it still.
  }
  const key = createHash("sha256").update(real).digest("hex").slice(0, 24);
  return join(resolveNdxHome(), "app-builds", `${key}.json`);
}

/** By file, so a test's own n-dx folder has its own. */
const stores = new Map<string, Held>();

interface Held {
  builds: Map<string, Build>;
  /** When the last step of a request was built, by request: nobody has decided on what came of it yet. */
  built: Map<string, string>;
}

function storeOf({ projectDir }: Where): Held & { path: string } {
  const path = buildsPath(projectDir);
  let held = stores.get(path);
  if (!held) stores.set(path, (held = read(path)));
  return { path, ...held };
}

function read(path: string): Held {
  const none: Held = { builds: new Map(), built: new Map() };
  if (!existsSync(path)) return none;
  try {
    const saved: unknown = JSON.parse(readFileSync(path, "utf-8"));
    if (!isRecord(saved)) return none;
    const builds = Array.isArray(saved.builds) ? saved.builds.filter(isBuild) : [];
    const built = Object.entries(isRecord(saved.built) ? saved.built : {});
    return {
      builds: new Map(builds.map((build) => [build.request, build])),
      built: new Map(built.filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    };
  } catch (err) {
    console.warn(`[app-build] the record of this project's builds could not be read: ${errorMessage(err)}`);
    return none;
  }
}

function isBuild(value: unknown): value is Build {
  return isRecord(value) && typeof value.request === "string" && typeof value.step === "string"
    && typeof value.phase === "string" && Array.isArray(value.without) && Array.isArray(value.kept);
}

export function buildsIn(ctx: Where): Build[] {
  return [...storeOf(ctx).builds.values()];
}

export function buildOf(ctx: Where, request: string): Build | undefined {
  return storeOf(ctx).builds.get(request);
}

/** The build whose step is `taskId`. */
export function buildOfStep(ctx: Where, taskId: string): Build | undefined {
  return buildsIn(ctx).find((build) => build.step === taskId && isBusy(build));
}

/** Replace what is known of a request's build. Always a new object, so who holds the old one can tell. */
export function putBuild(ctx: Where, build: Build): Build {
  const store = storeOf(ctx);
  store.builds.set(build.request, build);
  if (build.phase === "asked") store.built.delete(build.request);
  write(store);
  return build;
}

/** All of a request is built. Known until it is built again, or for as long as anybody could still want to try it. */
export function noteBuilt(ctx: Where, request: string): void {
  const store = storeOf(ctx), now = Date.now();
  for (const [other, at] of store.built) if (now - Date.parse(at) > REMEMBERED_MS) store.built.delete(other);
  store.built.set(request, new Date(now).toISOString());
  write(store);
}

export const builtIn = (ctx: Where): ReadonlyMap<string, string> => storeOf(ctx).built;

/** What a request's record is once nothing of its step is in the folder anymore. */
export function withoutTrouble(build: Build): Build {
  const { before: _before, pids: _pids, leftAt: _at, ...left } = withoutReason(build);
  return left;
}

/** A record that says nothing of what is in the folder and why, before it says something else. */
export function withoutReason(build: Build): Build {
  const { trouble: _trouble, troubleWhy: _why, stillInFolder: _still, cantSetAside: _cant, ...left } = build;
  return left;
}

/** Forget a build, unless a copy of the person's files is still to be decided on. */
export function endBuild(ctx: Where, { request }: Pick<Build, "request">): void {
  const store = storeOf(ctx);
  const build = store.builds.get(request);
  if (!build) return;
  if (build.kept.length > 0) {
    store.builds.set(request, { ...withoutTrouble(build), phase: "done" });
  } else {
    store.builds.delete(request);
  }
  write(store);
}

/** The hub gives up on a start long before this. Later, a start of the step is somebody's new one. */
const CALLED_OFF_MS = 5 * 60_000;

/** When a build was called off whose start may still be on its way here from the hub, by folder and step. */
const calledOff = new Map<string, number>();
const startKey = ({ projectDir }: Where, step: string): string => JSON.stringify([projectDir, step]);

/** Have the start of `step` that may still arrive refused, whatever became of its record by then. */
export function callOff(ctx: Where, step: string): void {
  calledOff.set(startKey(ctx, step), Date.now());
}

/** Whether the start of `step` that arrived was called off. Asking uses it up. */
export function takeCallOff(ctx: Where, step: string): boolean {
  const key = startKey(ctx, step), at = calledOff.get(key);
  calledOff.delete(key);
  return at !== undefined && Date.now() - at < CALLED_OFF_MS;
}

function write({ path, builds, built }: Held & { path: string }): void {
  try {
    if (builds.size === 0 && built.size === 0) return rmSync(path, { force: true });
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const record = { version: 1, builds: [...builds.values()], built: Object.fromEntries(built) };
    writeFileSync(`${path}.new`, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
    renameSync(`${path}.new`, path);
  } catch (err) {
    // What this server knows still holds; only the next one would not know of it.
    console.warn(`[app-build] the record of this project's builds could not be saved: ${errorMessage(err)}`);
  }
}

/** Read every record from disk again, as a server that was just started does. @internal for tests */
export function resetBuildStore(): void {
  stores.clear();
  calledOff.clear();
}
