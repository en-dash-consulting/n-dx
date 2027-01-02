/**
 * The acts `files-back` and `files-fine`: a person's own files that a build
 * changed, put back as they were, or left as they are now. Nothing is lost by
 * the first: what stood there is kept in the same copy.
 *
 * @module web/server/app/file-acts
 */

import type { ActReply } from "../../shared/index.js";
import type { ServerContext } from "../types.js";
import { inTheWay, wanted } from "./build-folder.js";
import { mayStillWork } from "./build-refusals.js";
import { buildOf, endBuild, putBuild, type Build, type BuildPhase, type KeptFiles } from "./build-store.js";
import type { Through } from "./hub-link.js";
import { letGo, putFilesBack, readKept, type PutBack } from "./own-files.js";
import { listed } from "./plain.js";
import { ActRefused } from "./refusal.js";
import { filesOf, IN_FOLDER, leaveThem, putThemBack, savedAsWell, savedOf } from "./stop-refusals.js";

const STILL_BUSY = "n-dx is still busy in this folder. Try again in a moment.";

const AT_WORK: ReadonlySet<BuildPhase> = new Set(["starting", "running", "stopping"]);

/** Refused as busy while anything is built in this folder: it would be changed under the build's hands. */
async function keptBy(ctx: ServerContext, through: Through, id: string): Promise<Build | undefined> {
  const now = await wanted(ctx, { id });
  // Without a plan nothing can be built here either.
  const busy = now instanceof ActRefused ? null : await inTheWay(ctx, through, now);
  if (busy) throw busy;
  const build = buildOf(ctx, id);
  // One that has recorded no run yet is known here alone.
  if (build && AT_WORK.has(build.phase)) throw mayStillWork(id, undefined);
  return build && build.kept.length > 0 ? build : undefined;
}

export async function filesBack(ctx: ServerContext, through: Through, id: string): Promise<ActReply> {
  const build = await keptBy(ctx, through, id);
  if (!build) return { ok: true, id };
  const failed: string[] = [], back = new Map<string, PutBack>();
  // The oldest copy first, so the newest one decides about a file that is in both.
  for (const { run } of build.kept.filter((k) => k.files.length > 0)) {
    const result = await putFilesBack(ctx.projectDir, run);
    if (result === null || result === "busy") {
      const ways = [putThemBack(id), leaveThem(id, build.kept)];
      if (result) throw new ActRefused(409, STILL_BUSY, ways, { needs: "busy" });
      throw new ActRefused(409, "n-dx could not put your files back. The copy of them is still kept.", ways);
    }
    failed.push(...result.failed);
    back.set(run, result);
  }
  // One the project has another version of was saved too, and that is what is said of it from here on.
  const known = build.kept.map((k) => {
    const { newer, stagedBack } = back.get(k.run) ?? { newer: k.newer, stagedBack: [] };
    return {
      ...k, newer, ...(stagedBack.length > 0 ? { stagedBack } : {}),
      ...(k.saved ? { saved: k.saved.filter((path) => !newer.includes(path)) } : {}),
    };
  });
  const kept = await readKept(ctx.projectDir, known) ?? known;
  settle(ctx, build, kept, filesOf(kept).length === 0);
  if (failed.length > 0) {
    const said = `n-dx could not put ${listed([...new Set(failed)])} back. The copy is still kept.`;
    throw new ActRefused(409, said, [putThemBack(id), leaveThem(id, kept)]);
  }
  if (savedOf(kept).length > 0) throw savedAsWell(id, kept);
  return { ok: true, id };
}

export async function filesFine(ctx: ServerContext, through: Through, id: string): Promise<ActReply> {
  const build = await keptBy(ctx, through, id);
  if (!build) return { ok: true, id };
  const left: KeptFiles[] = [];
  let isBusy = false;
  // A copy with nothing changed was not told of, so it is not what the person decides about.
  const isTold = (copy: KeptFiles): boolean => copy.files.length > 0 || copy.saved !== undefined || copy.replaced;
  for (const copy of build.kept.filter(isTold)) {
    const gone = await letGo(ctx.projectDir, copy.run);
    if (gone !== true) left.push(copy);
    isBusy ||= gone === "busy";
  }
  settle(ctx, build, [...build.kept.filter((copy) => !isTold(copy)), ...left]);
  if (isBusy) throw new ActRefused(409, STILL_BUSY, [leaveThem(id, left)], { needs: "busy" });
  if (left.length > 0) {
    const files = filesOf(left).length > 0 ? listed(filesOf(left)) : "your files";
    throw new ActRefused(409, `n-dx could not let go of the copy of ${files}. Nothing was lost.`,
      [leaveThem(id, left)]);
  }
  return { ok: true, id };
}

/** A record that was only there for its copy goes with it. `asTheyWere` when nothing of the person's is in the way anymore. */
function settle(ctx: ServerContext, { request }: Build, kept: KeptFiles[], asTheyWere = false): void {
  const now = buildOf(ctx, request);
  if (!now) return;
  const build = putBuild(ctx, { ...(asTheyWere && now.cantSetAside ? canBeSetAside(now) : now), kept });
  if (build.phase === "done") endBuild(ctx, build);
}

/** Its files were why it could not be set aside. One that went wrong has its reason on the record of its own run. */
function canBeSetAside(build: Build): Build {
  const { trouble: _trouble, troubleWhy: _why, cantSetAside: _cant, ...left } = build;
  return build.phase === "failed" ? left : { ...left, trouble: IN_FOLDER };
}
