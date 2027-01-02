/**
 * The act `stop-build`: take a build that waits out of the queue, or end one
 * that runs and set aside what its unfinished step had done. On a request that
 * is stopped already it only tries the setting aside again.
 *
 * Nothing is set aside while a process of the build is there, and nothing at all
 * for a step that has no save point from before it: then the folder is left as it
 * is, and the request says so.
 *
 * @module web/server/app/build-stop
 */

import type { ActReply, AppActs } from "../../shared/index.js";
import { dashboardExecutionsFor, SERVER_INSTANCE_ID, terminateTaskExecution } from "../routes-hench.js";
import { runStatusOf } from "../run-slot.js";
import type { ServerContext } from "../types.js";
import { callOffAsked } from "./build-acts.js";
import { takeBack } from "./build-begun.js";
import { isFinished, settleFinished } from "./build-finished.js";
import { liveRunOf, nextStep, wanted, type Wanted } from "./build-folder.js";
import { endAll, newestRunOf, processesOf, theBuilds, writtenAt } from "./build-processes.js";
import { savedSaid, savedSince } from "./build-saved.js";
import { sendingOf } from "./build-start.js";
import { buildOf, callOff, endBuild, isBusy, putBuild, withoutReason, withoutTrouble, type Build } from "./build-store.js";
import { takeOutOfQueue, waitingHere, type Through } from "./hub-link.js";
import { leftInFolder, readKept } from "./own-files.js";
import { listed } from "./plain.js";
import { ActRefused } from "./refusal.js";
import { isStep, requestOf } from "./requests.js";
import { bringBackStep, halfDoneSteps, setStepAside } from "./save-points.js";
import { filesFirst, filesOf, isStuck, NO_COPY, NOT_ENDED, notSetAside, recordOf, type StillThere } from "./stop-refusals.js";

/** A build the hub just took out of its queue to start arrives here within moments, and is then refused. */
const ARRIVES_WITHIN_MS = 1_000;

const done = (id: string): ActReply => ({ ok: true, id });

/** By folder and request: a second press joins the first. */
const stops = new Map<string, Promise<ActReply>>();

export function stopBuild(ctx: ServerContext, through: Through, { id }: AppActs["stop-build"]): Promise<ActReply> {
  const key = JSON.stringify([ctx.projectDir, id]);
  let stop = stops.get(key);
  if (!stop) stops.set(key, (stop = stopOne(ctx, through, id).finally(() => stops.delete(key))));
  return stop;
}

async function stopOne(ctx: ServerContext, through: Through, id: string): Promise<ActReply> {
  const known = buildOf(ctx, id);
  if (!known || !isBusy(known)) await callOffAsked(ctx, id);
  const build = buildOf(ctx, id);
  if (build && isBusy(build)) return stopOurs(ctx, { ...through, prefix: build.prefix, workspace: build.workspace }, build);

  const now = await wanted(ctx, { id });
  if (!(now instanceof ActRefused)) {
    const run = await liveRunOf(ctx, now);
    if (run) return stopRunning(ctx, through, recordFor(through, now, run.taskId, run.startedAt, build));
    if (await takeOutOthers(through, now)) return done(id);
  }
  if (build?.stillInFolder) return tryAgain(ctx, build);
  return finishHalf(ctx, id);
}

/** A build of the request that this app did not start, or no longer knows of. It has no save point. */
function recordFor(through: Through, now: Wanted, step: string, startedAt: string | null, known: Build | undefined): Build {
  const { prefix, workspace } = through, at = startedAt ?? new Date().toISOString();
  return {
    request: now.asked.id, step, without: [], phase: "running", askedAt: at, startedAt: at, server: SERVER_INSTANCE_ID, prefix, workspace,
    kept: known?.kept ?? [],
  };
}

async function takeOutOthers(through: Through, { plan, request }: Wanted): Promise<boolean> {
  if (!through.prefix) return false;
  const its = (await waitingHere(through) ?? []).filter((task) => requestOf(plan, plan.index.resolve(task)) === request);
  const taken = await Promise.all(its.map((task) => takeOutOfQueue(through, task)));
  return taken.includes(true);
}

async function stopOurs(ctx: ServerContext, through: Through, build: Build): Promise<ActReply> {
  const { request: id, step } = build;
  const isGoing = (): boolean => dashboardExecutionsFor(ctx.projectDir).some((e) => e.taskId === step);
  // From here on a start of it that is under way is refused, and what follows a run does nothing.
  let stopping = putBuild(ctx, { ...build, phase: "stopping" });
  if (build.phase === "running" || build.phase === "stopping") return stopRunning(ctx, through, stopping);

  await sendingOf(id);
  if (build.phase === "waiting") {
    const taken = await takeOutOfQueue(through, step);
    if (taken === null) {
      putBuild(ctx, build);
      throw new ActRefused(409, "n-dx could not take this out of the line, so it still waits for its turn.", [
        { label: "Try again", act: "stop-build", args: { id } },
      ]);
    }
    if (!taken) {
      // One that takes longer is refused all the same.
      callOff(ctx, step);
      await new Promise((resolve) => setTimeout(resolve, ARRIVES_WITHIN_MS));
    }
  }
  // It can have started in the moment between.
  stopping = buildOf(ctx, id) ?? stopping;
  if (isGoing()) return stopRunning(ctx, through, stopping);
  await stopped(ctx, stopping);
  return done(id);
}

/** Nothing of the unfinished step is in the folder. A request that has no finished step is as it was before it was asked for. */
async function stopped(ctx: ServerContext, build: Build, unnamed: readonly string[] = []): Promise<void> {
  if (build.startedAt === undefined) await takeBack(ctx, build);
  const now = await wanted(ctx, { id: build.request });
  const known = now instanceof ActRefused ? null : now;
  const isBuilt = known !== null && nextStep(known).of === "built";
  const hasBegun = build.startedAt !== undefined || (known?.request.children ?? []).some((s) => isStep(s) && s.status === "completed");
  // What a finished step saved is meant to stay.
  const isFinished = known?.plan.index.resolve(build.step)?.status === "completed";
  const said = [
    isFinished ? undefined : savedSaid(build).trouble,
    unnamed.length > 0 ? `This changed as well while it was being built, and was set aside with it: ${listed(unnamed)}.` : undefined,
  ].filter((sentence) => sentence !== undefined);
  const record = putBuild(ctx, { ...withoutTrouble(build), begun: undefined, phase: "stopped", ...(said.length > 0 ? { trouble: said.join(" ") } : {}) });
  if (isBuilt || !hasBegun) endBuild(ctx, record);
}

async function stopRunning(ctx: ServerContext, through: Through, build: Build): Promise<ActReply> {
  const { projectDir } = ctx, { step, startedAt, child } = build;
  putBuild(ctx, { ...build, phase: "stopping" });
  // Read first: a build that ends takes its AI's number out of the record.
  const run = newestRunOf(projectDir, step, startedAt), before = processesOf(projectDir, run);
  const started = child && !before.includes(child.pid) ? [child.pid] : [];
  const certain = [...await theBuilds(before, writtenAt(run)), ...await theBuilds(started, child?.at ?? "")];
  const others = before.filter((pid) => !certain.includes(pid));
  const { status, body } = await terminateTaskExecution(ctx, step, through.broadcast);
  if (status !== 200) console.warn(`[app-build] stopping a build answered ${status}: ${String(body.error)}`);
  const wrote = newestRunOf(projectDir, step, startedAt);
  const since = processesOf(projectDir, wrote).filter((pid) => !before.includes(pid));
  // The one number that is not from a record is that of the process this server itself just ended.
  const own = typeof body.pid === "number" && ![...before, ...since].includes(body.pid) ? [body.pid] : [];
  const left = [
    ...await endAll(certain), ...await endAll(others, writtenAt(run)), ...await endAll(since, writtenAt(wrote)), ...await endAll(own),
    // It may not have recorded a run yet, and an earlier server's is not this one's to end otherwise.
    ...await endAll(started.filter((pid) => !certain.includes(pid)), child?.at),
  ];

  const known: Build = { ...build, ...(wrote?.id ? { run: wrote.id } : {}), saved: await savedSince(projectDir, build) };
  if (left.length > 0) {
    return stays(ctx, { ...known, pids: left, leftAt: new Date().toISOString() }, { code: NOT_ENDED, files: [] });
  }
  return setAside(ctx, known, true);
}

/** Only ever for a record that says trying again can work. */
async function tryAgain(ctx: ServerContext, build: Build): Promise<ActReply> {
  // A build that ended by itself, or with its server, can have left its AI behind. Only its record names that.
  // What is surely the build's is ended like in any stop.
  const last = newestRunOf(ctx.projectDir, build.step, build.startedAt);
  const { pids = processesOf(ctx.projectDir, last), leftAt = writtenAt(last) } = build;
  const left = await endAll(pids, leftAt);
  if (left.length > 0) return stays(ctx, { ...build, pids: left, leftAt }, { code: NOT_ENDED, files: [] });
  // While something of it was left it could save more.
  const saved = build.pids || build.saved === undefined ? await savedSince(ctx.projectDir, build) : build.saved;
  return setAside(ctx, { ...build, saved }, false);
}

async function setAside(ctx: ServerContext, build: Build, isFirst: boolean): Promise<ActReply> {
  const { projectDir } = ctx, { before, run, request: id } = build, now = await wanted(ctx, { id });
  // What a finished step made is meant to stay, and its request says so when it can't be saved.
  if (!(now instanceof ActRefused) && isFinished(now, build)) {
    const kept = await readKept(projectDir, build.kept, build.startedAt, build.saved ?? []) ?? build.kept;
    await settleFinished(ctx, now, putBuild(ctx, { ...build, kept }));
    return done(id);
  }
  const result = before ? await askTwice(projectDir, before.id, run) : await withoutCopy(projectDir);
  const known: Build = { ...build, kept: await readKept(projectDir, build.kept, build.startedAt, build.saved ?? []) ?? build.kept };
  if (!result.ok) return stays(ctx, known, result);
  if (build.phase === "failed") {
    // It was not stopped but went wrong, and what its own record says of that is true still.
    endBuild(ctx, putBuild(ctx, known));
    return done(id);
  }
  await stopped(ctx, known, isFirst ? result.unnamed : []);
  return done(id);
}

type Tried = { ok: true; unnamed: string[] } | ({ ok: false } & StillThere);

/**
 * Asking again is safe, and gives the same answer when it had worked. A step
 * that is only partly in the folder, with files changed since, is made whole
 * first. Only ever for somebody who pressed for it: it takes those along.
 */
async function askTwice(projectDir: string, before: string, run: string | undefined): Promise<Tried> {
  let answer = await setStepAside(projectDir, before, run);
  if (!answer.ok && (answer.code === "not-noted" || answer.code === "no-answer")) answer = await setStepAside(projectDir, before, run);
  // Without the build's record nothing names the files, but they are the same.
  if (!answer.ok && answer.code === "not-found" && run) answer = await setStepAside(projectDir, before);
  if (answer.ok) return answer;
  const notDone: StillThere = answer;
  console.warn(`[app-build] a stopped step was not set aside (${answer.code}): ${answer.said}`);
  if (answer.code !== "changed-meanwhile" && !isStuck(notDone)) return answer;
  const listed = await halfDoneSteps(projectDir), half = listed.ok && listed.steps.find((step) => step.before === before);
  if (!half) return answer;
  const back = await bringBackStep(projectDir, half.aside);
  if (!back.ok) {
    console.warn(`[app-build] a step that is partly set aside could not be brought back (${back.code}): ${back.said}`);
    return { ...answer, isHalf: true };
  }
  return setStepAside(projectDir, before, run);
}

async function withoutCopy(projectDir: string): Promise<Tried> {
  const left = await leftInFolder(projectDir, []);
  return left?.length === 0 ? { ok: true, unnamed: [] } : { ok: false, code: NO_COPY, files: [] };
}

/** The folder is left as it is, and both the request and the answer say so. */
function stays(ctx: ServerContext, build: Build, still: StillThere): never {
  putBuild(ctx, { ...withoutReason(build), phase: build.phase === "failed" ? "failed" : "stopped", ...recordOf(still) });
  if (filesOf(build.kept).length > 0 && still.code !== NOT_ENDED) throw filesFirst(build.request, build.kept);
  const { running, kind } = runStatusOf(ctx);
  throw notSetAside(build.request, still, running ? kind : null);
}

/** A step of this request that was being set aside when n-dx ended, which another request's build ran into. */
async function finishHalf(ctx: ServerContext, id: string): Promise<ActReply> {
  const listed = await halfDoneSteps(ctx.projectDir);
  const half = listed.ok ? listed.steps.filter((step) => step.request === id) : [];
  for (const { before } of half) {
    const result = await askTwice(ctx.projectDir, before, undefined);
    if (!result.ok) throw notSetAside(id, result, null);
  }
  return done(id);
}
