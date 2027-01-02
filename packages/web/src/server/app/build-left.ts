/**
 * What builds that stopped or went wrong left in the folder, looked at before
 * something new is built there. hench only sees files that are not saved, and
 * would take all of them for the person's. This says whose they are.
 *
 * @module web/server/app/build-left
 */

import type { ServerContext } from "../types.js";
import { isFinished, settleFinished } from "./build-finished.js";
import { nextStep, type Wanted } from "./build-folder.js";
import { leftBehind, resultNotSaved } from "./build-refusals.js";
import { savedSaid } from "./build-saved.js";
import { buildOf, buildsIn, endBuild, putBuild, withoutTrouble, type Build } from "./build-store.js";
import { leftInFolder } from "./own-files.js";
import type { ActRefused } from "./refusal.js";
import { filesOf } from "./stop-refusals.js";

/**
 * Why nothing is built before that is set aside, or null. Its request's own
 * comes first. Building over it is accepted only once setting it aside was
 * tried and can't work, so that nothing is ever stuck for good. What a finished
 * step made is saved instead.
 */
export async function leftInTheWay(ctx: ServerContext, now: Wanted): Promise<ActRefused | null> {
  const { asked } = now, builds = buildsIn(ctx).filter((build) => build.stillInFolder || build.notSaved);
  for (const build of [...builds.filter((b) => b.request === asked.id), ...builds.filter((b) => b.request !== asked.id)]) {
    if (isFinished(now, build)) {
      if (await settleFinished(ctx, now, build) || asked.without.includes("unsaved-work")) continue;
      return resultNotSaved(asked, build.request, nextStep(now).of !== "built");
    }
    if (!await isThereStill(ctx, build)) continue;
    // The person's own files the build changed are decided on first.
    const canStay = build.cantSetAside === true && filesOf(build.kept).length === 0;
    if (canStay && asked.without.includes("unsaved-work")) continue;
    return leftBehind(asked, build.request, canStay);
  }
  return null;
}

/** False once somebody cleaned up or saved it all: then the build's record no longer says that it is there. */
async function isThereStill(ctx: ServerContext, build: Build): Promise<boolean> {
  const left = await leftInFolder(ctx.projectDir, build.before?.files ?? []);
  if (left?.length !== 0) return true;
  if (buildOf(ctx, build.request) !== build) return false;
  // One that went wrong has its reason on the record of its own run.
  if (build.phase === "failed") endBuild(ctx, build);
  else putBuild(ctx, { ...withoutTrouble(build), ...savedSaid(build) });
  return false;
}
