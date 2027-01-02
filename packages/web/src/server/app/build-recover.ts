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
import { takeBack } from "./build-begun.js";
import { isFinished, settleFinished } from "./build-finished.js";
import { nextStep, wanted } from "./build-folder.js";
import { mayBeThere, newestRunOf } from "./build-processes.js";
import { notStarted } from "./build-refusals.js";
import { finishHalfDone, troubleFrom } from "./build-start.js";
import { savedSaid, savedSince } from "./build-saved.js";
import { buildOf, buildsIn, endBuild, isBusy, putBuild, withoutTrouble, type Build } from "./build-store.js";
import { isLive } from "./builds.js";
import { leftInFolder, readKept } from "./own-files.js";
import { ActRefused } from "./refusal.js";
import { isStep } from "./requests.js";

/** How often a run whose server ended is looked at. */
const LOOK_MS = 5_000;

/** Take up what an earlier server left. Does nothing in a folder no build was asked for in. */
export async function takeUpBuilds(ctx: ServerContext): Promise<void> {
  const left = buildsIn(ctx).filter((build) => build.server !== SERVER_INSTANCE_ID);
  if (left.length === 0) return;
  try {
    // One whose setting aside was under way: its folder is only partly as it was.
    await finishHalfDone(ctx, { id: left[0]!.request, without: [], requestOf: () => undefined });
    for (const { request, phase, server } of left) {
      const build = buildOf(ctx, request);
      // One that this server started meanwhile is not left over anymore.
      if (build && isBusy(build) && build.phase === phase && build.server === server) await takeUp(ctx, build);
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
    await takeBack(ctx, mine);
    const now = await wanted(ctx, { id: build.request });
    if (buildOf(ctx, build.request) !== mine) return;
    // Between two steps: what is built stays, and the rest can be carried on.
    const hasBegun = !(now instanceof ActRefused) && (now.request.children ?? []).some((s) => isStep(s) && s.status === "completed");
    if (hasBegun) return void putBuild(ctx, { ...withoutTrouble(mine), begun: undefined, phase: "stopped" });
    const trouble = troubleFrom(notStarted({ id: build.request, without: build.without, requestOf: () => undefined }));
    return void putBuild(ctx, { ...withoutTrouble(mine), begun: undefined, phase: "failed", ...trouble });
  }
  await whenGone(ctx, mine);
}

/**
 * Not a build of ours to end: it is looked at until it ended, unless the person
 * stops it first. `wasGoing` once this server saw it work, so its end is its own.
 */
async function whenGone(ctx: ServerContext, build: Build, wasGoing = false): Promise<void> {
  if (buildOf(ctx, build.request) !== build) return;
  const { child } = build;
  // It works for minutes before it records a run when it waits for free memory.
  const works = (await runsNow(ctx, new Date())).some((run) => run.taskId === build.step && isLive(run));
  if (works || (child && await mayBeThere(child.pid, child.at))) {
    setTimeout(() => {
      whenGone(ctx, build, true).catch((err: unknown) => console.error(`[app-build] a build could not be looked at: ${errorMessage(err)}`));
    }, LOOK_MS).unref();
    return;
  }
  const { projectDir } = ctx, { before } = build;
  const saved = await savedSince(projectDir, build);
  const kept = await readKept(projectDir, build.kept, build.startedAt, saved ?? []) ?? build.kept;
  const left = before ? await leftInFolder(projectDir, before.files) : [];
  const run = newestRunOf(projectDir, build.step, build.startedAt);
  if (!run) await takeBack(ctx, build);
  const now = await wanted(ctx, { id: build.request });
  if (buildOf(ctx, build.request) !== build) return;
  const known: Build = { ...withoutTrouble(build), begun: undefined, saved, kept, ...(run?.id ? { run: run.id } : {}) };
  // It finished its step all the same: nothing to say of this one, and what is left to build can be carried on.
  if (run?.status === "completed") {
    const isBuilt = !(now instanceof ActRefused) && nextStep(now).of === "built";
    if (isBuilt) endBuild(ctx, putBuild(ctx, known));
    else putBuild(ctx, { ...known, phase: "stopped" });
    return;
  }
  // It was finished, and everything ended before its work was saved.
  if (!(now instanceof ActRefused) && isFinished(now, build)) {
    await settleFinished(ctx, now, putBuild(ctx, { ...known, before }));
    return;
  }
  const isLeft = before !== undefined && left?.length !== 0;
  if (wasGoing && run && run.status !== "running" && run.status !== "cancelled") {
    // It went wrong, and its own record says why.
    return void putBuild(ctx, { ...known, phase: "failed", ...(isLeft ? { before, stillInFolder: true } : {}) });
  }
  putBuild(ctx, {
    ...known, phase: "stopped",
    ...(isLeft ? {
      before, stillInFolder: true, trouble: "What it had done is still in the folder.",
      troubleWhy: "n-dx ended while this was being built.",
    } : savedSaid(known)),
  });
}
