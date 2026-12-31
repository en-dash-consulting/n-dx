/**
 * The builds a server that is gone had asked for, taken up by the next one.
 *
 * None goes on by itself. While its run still works the request is building and
 * can be stopped; once that is gone it is stopped, and can be carried on. One
 * that waits in the hub's queue goes on waiting. Setting aside is only finished
 * where it was begun, because it takes along what the person changed since.
 *
 * @module web/server/app/build-recover
 */

import { errorMessage } from "../response-utils.js";
import { SERVER_INSTANCE_ID } from "../routes-hench.js";
import type { ServerContext } from "../types.js";
import { runsNow } from "./app-groups.js";
import { newestRunOf } from "./build-processes.js";
import { notStarted } from "./build-refusals.js";
import { finishHalfDone, troubleFrom, withoutTrouble } from "./build-start.js";
import { buildOf, buildsIn, endBuild, isBusy, putBuild, type Build } from "./build-store.js";
import { isLive } from "./builds.js";
import { leftInFolder, readKept } from "./own-files.js";

/** How often a run whose server ended is looked at. */
const LOOK_MS = 5_000;

/** Take up what an earlier server left. Does nothing in a folder no build was asked for in. */
export async function takeUpBuilds(ctx: ServerContext): Promise<void> {
  const left = buildsIn(ctx).filter((build) => build.server !== SERVER_INSTANCE_ID);
  if (left.length === 0) return;
  try {
    // One whose setting aside was under way: its folder is only partly as it was.
    await finishHalfDone(ctx, { id: left[0]!.request, without: [], requestOf: () => undefined });
    for (const { request } of left) {
      const build = buildOf(ctx, request);
      if (build && isBusy(build)) await takeUp(ctx, build);
    }
  } catch (err) {
    console.error(`[app-build] the builds of an earlier server could not be taken up: ${errorMessage(err)}`);
  }
}

async function takeUp(ctx: ServerContext, build: Build): Promise<void> {
  // Its turn can come this very moment, and whoever starts it goes by the record as it is.
  if (build.phase === "waiting") return;
  const mine = putBuild(ctx, { ...build, server: SERVER_INSTANCE_ID });
  // It was on its way to the hub, which has it in line now if it had arrived.
  if (build.phase === "asked" && build.prefix) return void putBuild(ctx, { ...mine, phase: "waiting" });
  if (build.phase === "asked" || build.phase === "starting") {
    const trouble = troubleFrom(notStarted({ id: build.request, without: build.without, requestOf: () => undefined }));
    return void putBuild(ctx, { ...withoutTrouble(mine), phase: "failed", ...trouble });
  }
  await whenGone(ctx, mine);
}

/** Not a build of ours to end: it is looked at until it ended, unless the person stops it first. */
async function whenGone(ctx: ServerContext, build: Build): Promise<void> {
  if (buildOf(ctx, build.request) !== build) return;
  const its = (await runsNow(ctx, new Date())).find((run) => run.taskId === build.step && isLive(run));
  if (its) {
    setTimeout(() => {
      whenGone(ctx, build).catch((err: unknown) => console.error(`[app-build] a build could not be looked at: ${errorMessage(err)}`));
    }, LOOK_MS).unref();
    return;
  }
  const { projectDir } = ctx, { before } = build;
  const kept = await readKept(projectDir, build.kept, build.startedAt) ?? build.kept;
  const left = before ? await leftInFolder(projectDir, before.files) : [];
  if (buildOf(ctx, build.request) !== build) return;
  const run = newestRunOf(projectDir, build.step, build.startedAt);
  const known: Build = { ...withoutTrouble(build), kept, ...(run?.id ? { run: run.id } : {}) };
  // It finished its step all the same: there may be more to build, and nothing to say of this one.
  if (run?.status === "completed") return endBuild(ctx, putBuild(ctx, known));
  putBuild(ctx, {
    ...known, phase: "stopped",
    ...(before && left?.length !== 0 ? {
      before, stillInFolder: true, trouble: "What it had done is still in the folder.",
      troubleWhy:"n-dx ended while this was being built.",
    } : {}),
  });
}
