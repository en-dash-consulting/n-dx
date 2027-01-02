/**
 * The acts `save-files` and `my-version-back`: files somebody added, saved in
 * the project in their own name, or put back as they had them after the
 * project's own check changed them. hench does both (`hench unsaved`).
 *
 * @module web/server/app/save-files
 */

import type { ActReply, AppActs } from "../../shared/index.js";
import type { ServerContext } from "../types.js";
import { savedNow } from "./app-groups.js";
import { inTheWay, isGoingOn, wanted } from "./build-folder.js";
import { mayStillWork } from "./build-refusals.js";
import { buildOf, buildsIn, isBusy } from "./build-store.js";
import { askUnsaved, logged } from "./hench-unsaved.js";
import type { Through } from "./hub-link.js";
import { isTheirs } from "./own-files.js";
import { listed } from "./plain.js";
import { ActRefused } from "./refusal.js";
import { notPutBack, notSaved, waitsHere } from "./save-files-refusals.js";
import { filesOf, leaveThem, putThemBack, savedOf, stagedOf } from "./stop-refusals.js";

/** Refused as busy while anything is built in this folder or waits for its turn there. */
async function refuseWhileBuilt(ctx: ServerContext, through: Through, id: string): Promise<void> {
  const own = buildOf(ctx, id);
  if (own && isBusy(own) && await isGoingOn(ctx, own)) throw own.phase === "waiting" ? waitsHere(id) : mayStillWork(id, undefined);
  const now = await wanted(ctx, { id });
  // Without a plan nothing can be built here either.
  const busy = now instanceof ActRefused ? null : await inTheWay(ctx, through, now);
  if (busy) throw busy;
}

/** What a build changed of the person's own is decided on first: nobody has said yet which version is theirs. */
function refuseUnsettled(ctx: ServerContext, paths: readonly string[]): void {
  for (const { request, kept } of buildsIn(ctx)) {
    const its = new Set([...filesOf(kept), ...savedOf(kept), ...stagedOf(kept)]), files = paths.filter((path) => its.has(path));
    if (files.length === 0) continue;
    const it = files.length === 1 ? "it" : "them";
    throw new ActRefused(
      409, `${listed(files)} changed while something was being built. Say first whether ${it} should go back to how you had ${it}.`,
      [putThemBack(request), leaveThem(request, kept)],
    );
  }
}

export async function saveFiles(ctx: ServerContext, through: Through, args: AppActs["save-files"]): Promise<ActReply> {
  const paths = args.files.map(({ path }) => path);
  await refuseWhileBuilt(ctx, through, args.id);
  refuseUnsettled(ctx, paths);
  if (!paths.every(isTheirs)) throw notSaved(args, { code: "usage", files: [], versions: [] });
  const answer = await askUnsaved(ctx.projectDir, "save", args.files);
  if (!answer.ok) {
    logged("save", answer);
    throw notSaved(args, answer);
  }
  savedNow(ctx, paths);
  return { ok: true, id: args.id };
}

export async function myVersionBack(ctx: ServerContext, through: Through, args: AppActs["my-version-back"]): Promise<ActReply> {
  await refuseWhileBuilt(ctx, through, args.id);
  const answer = await askUnsaved(ctx.projectDir, "put-mine-back", args.files);
  if (answer.ok) return { ok: true, id: args.id };
  logged("put-mine-back", answer);
  throw notPutBack(args, answer);
}
