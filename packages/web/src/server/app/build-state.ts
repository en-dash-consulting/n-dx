/**
 * What the builds this app asked for add to the state answer: a build that
 * waits and its place in line, one the person stopped, why one did not start,
 * and which of the person's own files it changed. Reads, and writes nothing.
 *
 * @module web/server/app/build-state
 */

import type { HubAdmissionHeader } from "../../shared/index.js";
import { MAX_HEADER_QUEUE_ENTRIES } from "../../shared/index.js";
import type { ServerContext } from "../types.js";
import { WorkspaceScoped } from "../workspace-scoped.js";
import { notStarted } from "./build-refusals.js";
import { buildsIn, isBusy, type Build } from "./build-store.js";
import type { AskedBuild } from "./requests.js";
import { filesOf, keptSaid, savedOf, stagedOf } from "./stop-refusals.js";

/** A build that just left the queue takes a moment to arrive here. */
const ARRIVES_WITHIN_MS = 10_000;

/** Since when a waiting build is in nobody's queue, by request. */
const missing = new WorkspaceScoped<Map<string, number>>(() => new Map());

/** By the request's id. `admission` is what the hub says of its queue with this read; null without one. */
export function askedBuilds(ctx: ServerContext, admission: HubAdmissionHeader | null, now: number): Map<string, AskedBuild> {
  const lost = missing.get(ctx), builds = buildsIn(ctx);
  for (const request of lost.keys()) if (!builds.some((b) => b.request === request && b.phase === "waiting")) lost.delete(request);
  return new Map(builds.map((build) => [build.request, shown(build, admission, lost, now)]));
}

function shown(build: Build, admission: HubAdmissionHeader | null, lost: Map<string, number>, now: number): AskedBuild {
  const { request, step, kept, askedAt, run } = build;
  const changed = filesOf(kept), files = [...new Set([...changed, ...savedOf(kept), ...stagedOf(kept)])], filesSaid = keptSaid(kept);
  const its = {
    step, since: askedAt, ...(run ? { run } : {}), ...(files.length > 0 ? { filesKept: files } : {}), ...(filesSaid ? { filesSaid } : {}),
  };
  if (build.phase === "waiting") {
    const entry = admission?.queue?.find((e) => e.taskId === step && e.workspace === build.workspace);
    // Only the first of a long queue are sent with a read.
    const isGone = !entry && admission?.queue !== undefined && admission.queue.length < MAX_HEADER_QUEUE_ENTRIES;
    if (!isGone) lost.delete(request);
    else if (!lost.has(request)) lost.set(request, now);
    if (isGone && now - lost.get(request)! >= ARRIVES_WITHIN_MS) {
      return { ...its, is: "failed", trouble: notStarted({ id: request, without: [], requestOf: () => undefined }).reply.said };
    }
    return { ...its, is: "waiting", ...(entry?.position ? { place: entry.position } : {}) };
  }
  // Between two steps the time is still that of the step before.
  const began = build.phase === "running" || build.phase === "stopping" ? build.startedAt : undefined;
  if (isBusy(build)) return { ...its, is: "going", ...(began ? { began } : {}) };
  const { trouble, troubleWhy, stillInFolder, notSaved } = build;
  return {
    ...its, is: build.phase === "done" ? "done" : build.phase === "stopped" ? "stopped" : "failed",
    ...(trouble ? { trouble } : {}), ...(troubleWhy ? { troubleWhy } : {}), 
    // Setting a step aside is refused while the person's own files differ, so those are settled first.
    ...(stillInFolder && changed.length === 0 ? { stillInFolder } : {}), ...(notSaved ? { notSaved } : {}),
  };
}
