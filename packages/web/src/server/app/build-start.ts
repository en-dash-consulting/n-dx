/**
 * Starting the steps of a request, one after the other.
 *
 * A step is started by the one route there is for it: through the hub when the
 * page came through it, so its limits and its queue hold, and otherwise by the
 * start inside this server. What belongs to a step right before its process
 * starts, and what follows when it ends, is hooked into that start
 * (`../step-hooks.ts`), because one that waited in the queue arrives there with
 * nobody asking.
 *
 * What `build-store.ts` holds for a request is replaced and never edited. So
 * whoever waited for something can tell by it whether the person stopped the
 * build meanwhile.
 *
 * @module web/server/app/build-start
 */

import { errorMessage } from "../response-utils.js";
import { dashboardExecutionsFor, SERVER_INSTANCE_ID, startTaskExecution, type RunEnd } from "../routes-hench.js";
import { setStepHooks, type StepHooks } from "../step-hooks.js";
import { isProjectRestricted } from "../trust-gate.js";
import type { ServerContext } from "../types.js";
import { takeBack } from "./build-begun.js";
import { aheadRefusal, optionsOf, readAnswer, routeRefusal } from "./build-check.js";
import { isFinished, notSavedYet, saveFinished } from "./build-finished.js";
import { inTheWay, markedAsBlocked, nextStep, notBuildable, wanted, type Wanted } from "./build-folder.js";
import { newestRunOf } from "./build-processes.js";
import {
  busyWith, fromRunEnd, halfSetAside, noSavePoint, notStarted, ownRefusal, restricted, type Asked,
} from "./build-refusals.js";
import { savedSaid, savedSince } from "./build-saved.js";
import { buildOf, buildOfStep, callOff, endBuild, putBuild, takeCallOff, withoutTrouble, type Build } from "./build-store.js";
import { startThroughHub, takeOutOfQueue, waitingHere, type HubAnswer, type Through } from "./hub-link.js";
import { leftInFolder, readKept } from "./own-files.js";
import { ActRefused } from "./refusal.js";
import { halfDoneSteps, savePoint, setStepAside, type NotDone } from "./save-points.js";

/** Starts that have not been answered yet, by the request's id. Stopping one waits for its answer. */
const sending = new Map<string, Promise<unknown>>();

export const sendingOf = (request: string): Promise<unknown> | undefined => sending.get(request);

/** Set once the server ends: it ends its builds itself, and the next one takes it from there. */
let ending = false;

export function leaveBuildsToTheNextServer(): void {
  ending = true;
}

/** @internal for tests */
export function resetBuildStarts(): void {
  ending = false;
  sending.clear();
}

/**
 * Start `step` of a request. A refusal comes back once the record is as it was
 * before (`previous`). Null: it started, it waits, or somebody stopped it.
 * `press` is what the record says of the press it comes from.
 */
export async function startStep(
  ctx: ServerContext, through: Through, asked: Asked, step: string, previous: Build | undefined,
  press: Pick<Build, "begun" | "markedAround">,
): Promise<ActRefused | null> {
  const build = putBuild(ctx, {
    request: asked.id, step, without: [...asked.without], phase: "asked", askedAt: new Date().toISOString(),
    server: SERVER_INSTANCE_ID, prefix: through.prefix, workspace: through.workspace, kept: previous?.kept ?? [],
    ...press,
  });
  const answering = send(ctx, through, build);
  sending.set(asked.id, answering);
  const answer = await answering.finally(() => sending.delete(asked.id));
  const now = buildOf(ctx, asked.id);
  if (now?.phase === "stopping" || now?.askedAt !== build.askedAt) {
    // Stopped while it was sent. One that got in line meanwhile is taken out again.
    if (answer?.body.queued === true && !await takeOutOfQueue(through, step)) callOff(ctx, step);
    return null;
  }
  if (answer?.status === 202 && answer.body.queued === true) {
    if (now.phase === "asked") putBuild(ctx, { ...now, phase: "waiting" });
    return null;
  }
  // Also without an answer: it can have started all the same.
  if (now.phase === "running") return null;
  const refusal = answer ? await readAnswer(ctx, asked, answer.status, answer.body) : notStarted(asked);
  if (buildOf(ctx, asked.id) !== now) return null;
  if (previous) putBuild(ctx, previous);
  else endBuild(ctx, now);
  return refusal;
}

async function send(ctx: ServerContext, through: Through, { step, without }: Build): Promise<HubAnswer | null> {
  const request = { taskId: step, options: optionsOf(without) };
  if (through.prefix) return startThroughHub(through, request);
  try {
    return await startTaskExecution(ctx, request, through.broadcast, { exclusiveCheckout: true });
  } catch (err) {
    console.error(`[app-build] a build could not be started: ${errorMessage(err)}`);
    return null;
  }
}

/* ------------------------------------------------ right before the process */

/** Finish what was being set aside when n-dx or the computer ended. The refusal when that does not work. */
export async function finishHalfDone(ctx: ServerContext, asked: Asked): Promise<ActRefused | null> {
  const listed = await halfDoneSteps(ctx.projectDir);
  if (!listed.ok) {
    console.warn(`[app-build] the save points could not be listed (${listed.code}): ${listed.said}`);
    return null;
  }
  for (const { before, request } of listed.steps) {
    const done = await setStepAside(ctx.projectDir, before);
    if (!done.ok) {
      console.warn(`[app-build] a step could not be set aside the rest of the way (${done.code}): ${done.said}`);
      return halfSetAside(asked.requestOf(request) ?? { id: request, label: "something else" });
    }
    const build = buildOf(ctx, request);
    if (build?.before?.id === before) putBuild(ctx, { ...withoutTrouble(build), ...(build.phase === "stopped" ? savedSaid(build) : {}) });
  }
  return null;
}

async function pointBefore(ctx: ServerContext, asked: Asked): Promise<NonNullable<Build["before"]> | ActRefused> {
  const refused = (not: NotDone): ActRefused => {
    console.warn(`[app-build] no save point was made (${not.code}): ${not.said}`);
    return noSavePoint(asked, not);
  };
  const first = await savePoint(ctx.projectDir, asked.id);
  if (first.ok) return first;
  if (first.code !== "half-done") return refused(first);
  const half = await finishHalfDone(ctx, asked);
  if (half) return half;
  const second = await savePoint(ctx.projectDir, asked.id);
  return second.ok ? second : refused(second);
}

/** Asked at every start. Nobody presses anything here, so a mark that was accepted before is not accepted again. */
const notAllowed = (ctx: ServerContext, now: Wanted, build: Build): ActRefused | null =>
  (isProjectRestricted(ctx.projectDir) ? restricted() : notBuildable(now) ?? markedAsBlocked(now, build.markedAround));

const CALLED_OFF = { status: 409, body: { error: "The build was stopped before it started." } };
const isStarting = ({ phase }: Build): boolean => phase === "asked" || phase === "waiting" || phase === "starting";

const hooks: StepHooks = {
  async beforeStart(ctx, step) {
    const build = buildOfStep(ctx, step);
    if (!build || build.phase === "stopping") {
      // It can arrive after the stop was answered, when the record is gone or says so.
      const isLate = takeCallOff(ctx, step);
      return build || isLate ? CALLED_OFF : null;
    }
    if (!isStarting(build)) return null;
    // One that waited while the server was restarted is this server's from here on.
    const starting = putBuild(ctx, { ...build, phase: "starting", server: SERVER_INSTANCE_ID });
    const no = (refusal: ActRefused) => ({ status: 409, body: ownRefusal(refusal) });

    const now = await wanted(ctx, { id: build.request, without: build.without });
    if (now instanceof ActRefused) return no(now);
    // Either can have changed since the button was pressed, and the start below knows of neither.
    const cant = notAllowed(ctx, now, build);
    if (cant) return no(cant);
    // The queue lets two builds of one folder through when there is room for both.
    const other = await inTheWay(ctx, { prefix: null, workspace: null }, now, step);
    if (other) return no(other);
    const before = await pointBefore(ctx, now.asked);
    if (buildOf(ctx, build.request) !== starting) return CALLED_OFF;
    if (before instanceof ActRefused) return no(before);
    const meanwhile = dashboardExecutionsFor(ctx.projectDir).find((e) => e.taskId !== step);
    if (meanwhile) return no(busyWith(now.asked, now.asked.requestOf(meanwhile.taskId) ?? null));
    putBuild(ctx, { ...starting, before: { id: before.id, files: before.files, head: before.head }, startedAt: new Date().toISOString() });
    return null;
  },

  started(ctx, step, broadcast, { pid, ended }) {
    const build = buildOfStep(ctx, step);
    if (!build || !isStarting(build)) return;
    const child = pid === undefined ? {} : { child: { pid, at: new Date().toISOString() } };
    const running = putBuild(ctx, { ...build, phase: "running", ...child });
    ended.then((end) => afterRun(ctx, broadcast, running, end))
      .catch((err: unknown) => console.error(`[app-build] what follows a build failed: ${errorMessage(err)}`));
  },

  refused(ctx, step, status, body) {
    const build = buildOfStep(ctx, step);
    // While somebody waits for the answer, it says so. One that waited for its turn has only the request to say it on.
    if (!build || !isStarting(build) || sending.has(build.request)) return;
    refusedAtItsTurn(ctx, build, status, body)
      .catch((err: unknown) => console.error(`[app-build] why a build did not start could not be said: ${errorMessage(err)}`));
  },
};
setStepHooks(hooks);

async function refusedAtItsTurn(ctx: ServerContext, build: Build, status: number, body: Record<string, unknown>): Promise<void> {
  // Somebody else's start of the same step was refused, and ours still has its place.
  if (build.phase === "waiting" && (await waitingHere(build))?.includes(build.step)) return;
  const now = await wanted(ctx, { id: build.request, without: build.without });
  const refusal = now instanceof ActRefused ? now : markedAsBlocked(now, build.markedAround) ?? await readAnswer(ctx, now.asked, status, body);
  if (refusal) await failed(ctx, build, build, refusal);
}

/* ------------------------------------------------------- after the process */

/** A step ended by itself: start the next one, or say why it is not finished. */
async function afterRun(ctx: ServerContext, broadcast: Through["broadcast"], running: Build, end: RunEnd): Promise<void> {
  const isOver = (): boolean => ending || buildOf(ctx, running.request) !== running;
  if (isOver()) return;
  const { projectDir } = ctx;
  const run = newestRunOf(projectDir, running.step, running.startedAt)?.id;
  const saved = await savedSince(projectDir, running);
  const kept = await readKept(projectDir, running.kept, running.startedAt, saved ?? []) ?? running.kept;
  const now = await wanted(ctx, { id: running.request, without: running.without });
  if (isOver()) return;
  // One that recorded itself has done something.
  const build: Build = { ...running, saved, kept, ...(run ? { run, begun: undefined } : {}) };
  if (now instanceof ActRefused) return failed(ctx, running, build, now);

  const next = nextStep(now), isDone = isFinished(now, running);
  if (next.of !== "built" && !isDone) {
    if (!end.ok) console.warn(`[app-build] a build ended without finishing its step (exit ${end.exitCode}): ${end.output}`);
    // One that recorded itself says why on its own record.
    return failed(ctx, running, build, fromRunEnd(now.asked, end.output) ?? (run ? undefined : notStarted(now.asked)));
  }
  // One that was killed can have finished its step and not saved it.
  if (!end.ok && isDone && !await saveFinished(ctx, now, build)) {
    if (!isOver()) putBuild(ctx, notSavedYet(build));
    return;
  }
  if (isOver()) return;
  if (next.of === "built") return endBuild(ctx, putBuild(ctx, build));
  const between = putBuild(ctx, { ...withoutTrouble(build), begun: undefined, saved: [], phase: "asked" });
  if (next.of === "waits") return failed(ctx, between, between, next.refusal);
  await goOn(ctx, { prefix: running.prefix, workspace: running.workspace, broadcast }, now, next.id, between);
}

async function goOn(ctx: ServerContext, through: Through, now: Wanted, step: string, between: Build): Promise<void> {
  // The step that just ended can have changed what the project lets the AI do. Nothing is asked of hench before that.
  const ahead = notAllowed(ctx, now, between) ?? await routeRefusal(ctx, now.asked, step) ?? await aheadRefusal(ctx, now.asked, step);
  if (ending || buildOf(ctx, between.request) !== between) return;
  if (ahead) return failed(ctx, between, between, ahead);
  const refusal = await startStep(ctx, through, now.asked, step, between, { markedAround: between.markedAround });
  if (refusal) await failed(ctx, between, between, refusal);
}

/** Say on the request why its build is not going on. `known` is what the store holds, unless somebody stopped it. */
async function failed(ctx: ServerContext, known: Build, build: Build, refusal: ActRefused | undefined): Promise<void> {
  const left = build.before ? await leftInFolder(ctx.projectDir, build.before.files) : [];
  if (ending || buildOf(ctx, known.request) !== known) return;
  await takeBack(ctx, build);
  if (ending || buildOf(ctx, known.request) !== known) return;
  putBuild(ctx, {
    ...withoutTrouble(build), begun: undefined, phase: "failed", ...(refusal ? troubleFrom(refusal) : {}),
    ...(build.before && left?.length !== 0 ? { before: build.before, stillInFolder: true } : {}),
  });
}

/** A refusal's first sentence is what is wrong, and the rest says more of it. */
export function troubleFrom({ reply: { said } }: ActRefused): Pick<Build, "trouble" | "troubleWhy"> {
  const [trouble, ...more] = said.split(/(?<=[.?]) (?=[A-Z])/);
  return { trouble, ...(more.length > 0 ? { troubleWhy: more.join(" ") } : {}) };
}
