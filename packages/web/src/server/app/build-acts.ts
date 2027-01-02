/**
 * The act `build-now`, and `carry-on`, which is the same without anything
 * accepted before: both go on at the first unfinished step.
 *
 * Everything that would refuse the start is asked first, so a refusal has
 * changed nothing. The project's trust comes before all of it, and neither it
 * nor changed settings are ever accepted here. `without` is for this build only
 * and saved nowhere. "blocked" in it is for this press only.
 *
 * @module web/server/app/build-acts
 */

import type { ActReply, AppActs } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import type { V2Tree } from "../rex-gateway.js";
import { isProjectRestricted } from "../trust-gate.js";
import type { ServerContext } from "../types.js";
import { takeBack, type Begun } from "./build-begun.js";
import { aheadRefusal, routeRefusal } from "./build-check.js";
import { begin, busyNow, inTheWay, isGoingOn, markedAround, markedAsBlocked, nextStep, notBuildable, wanted, type Wanted } from "./build-folder.js";
import { leftInTheWay } from "./build-left.js";
import { builtAlready, notStarted, restricted } from "./build-refusals.js";
import { finishHalfDone, startStep } from "./build-start.js";
import { buildOf, isBusy } from "./build-store.js";
import type { Through } from "./hub-link.js";
import type { PlanEdit } from "./plan-acts.js";
import { ActRefused } from "./refusal.js";
import { isStep } from "./requests.js";

/** Writes one edit of the plan. */
export type Write = (edit: (tree: V2Tree, now: Date) => PlanEdit) => Promise<string>;

/** What a folder is being asked to build, from the press until it is refused or started. */
const pressed = new Map<string, { id: string; answer: Promise<ActReply> }>();

/** Requests whose build was asked for and has no record yet, by folder and request. Stopping one keeps it from starting. */
const asking = new Map<string, { answer: Promise<ActReply>; isOff: boolean }>();
const askingKey = ({ projectDir }: ServerContext, id: string): string => JSON.stringify([projectDir, id]);

/** @internal for tests */
export const isAsked = (ctx: ServerContext, id: string): boolean => asking.has(askingKey(ctx, id));

/** Call off a build of `id` that was asked for and has no record yet, and wait for its answer. */
export async function callOffAsked(ctx: ServerContext, id: string): Promise<void> {
  const asked = asking.get(askingKey(ctx, id));
  if (!asked) return;
  asked.isOff = true;
  await asked.answer.catch(() => undefined);
}

export function buildNow(ctx: ServerContext, through: Through, args: AppActs["build-now"], write: Write): Promise<ActReply> {
  const key = askingKey(ctx, args.id), answer = press(ctx, through, args, write);
  // A second press gets the answer of the first, and is called off with it.
  if (asking.has(key)) return answer;
  asking.set(key, { answer, isOff: false });
  return answer.finally(() => asking.delete(key));
}

async function press(ctx: ServerContext, through: Through, args: AppActs["build-now"], write: Write): Promise<ActReply> {
  if (isProjectRestricted(ctx.projectDir)) throw restricted();
  const released = args.without?.includes("blocked") ?? false;
  const now = await wanted(ctx, { id: args.id, without: args.without?.filter((risk) => risk !== "blocked") });
  if (now instanceof ActRefused) throw now;
  const cant = notBuildable(now);
  if (cant) throw cant;

  const { id } = now.asked, other = pressed.get(ctx.projectDir);
  if (other) {
    // Pressing twice is not a mistake: the second press gets the first one's answer.
    if (other.id === id) return other.answer;
    throw await busyNow(ctx, now, now.asked.requestOf(other.id) ?? null);
  }
  const answer = build(ctx, through, now, released, write).finally(() => pressed.delete(ctx.projectDir));
  pressed.set(ctx.projectDir, { id, answer });
  return answer;
}

/** `save` with `build`: what was saved stays saved, so a refusal of its build has the request's id. */
export async function buildSaved(ctx: ServerContext, through: Through, id: string, write: Write): Promise<ActReply> {
  try {
    return await buildNow(ctx, through, { id }, write);
  } catch (err) {
    if (!(err instanceof ActRefused)) console.error(`[app-act] a saved request could not be built: ${errorMessage(err)}`);
    const { status, reply } = err instanceof ActRefused ? err : notStarted({ id, without: [], requestOf: () => undefined });
    const { ok: _ok, said, ways, ...more } = reply;
    throw new ActRefused(status, said, ways, { ...more, id });
  }
}

async function build(ctx: ServerContext, through: Through, now: Wanted, released: boolean, write: Write): Promise<ActReply> {
  const { asked } = now, { id } = asked;
  const known = buildOf(ctx, id);
  if (known && isBusy(known) && await isGoingOn(ctx, known)) return { ok: true, id };

  const next = nextStep(now);
  if (next.of === "built" && !known?.notSaved) throw builtAlready(id);
  const unsettled = markedAsBlocked(now, true);
  if (unsettled) throw unsettled;
  const busy = await inTheWay(ctx, through, now, next.of === "step" ? next.id : undefined);
  if (busy) throw busy;
  const left = await leftInTheWay(ctx, now);
  if (left) throw left;
  // All there was to do was to save what its last step made.
  if (next.of === "built") return { ok: true, id };
  const half = await finishHalfDone(ctx, asked);
  if (half) throw half;
  if (next.of === "waits") throw next.refusal;

  // A step that is blocked or failed too often is pending again once it is written down, which comes after every question.
  // That it is marked as blocked is asked last: the answer holds for one press, and nothing else is to be asked after it.
  const refused = await routeRefusal(ctx, asked, next.id, true) ?? await aheadRefusal(ctx, asked, next.id) ?? markedAsBlocked(now, released);
  if (refused) throw refused;
  // The later ones too: nobody presses anything between two steps.
  const failing = (now.request.children ?? []).filter((step) => isStep(step) && step.status === "failing").map((step) => step.id);
  let step = next.id, begun: Begun | undefined;
  await write((tree, at) => {
    const edit = begin(tree, asked, { step: next.id, failing, released }, at);
    ({ step, begun } = edit);
    return edit;
  });
  // Stopped while all that was asked. From here on it has a record, and stopping goes by that.
  const isOff = asking.get(askingKey(ctx, id))?.isOff ?? false;
  // One that was lost from the queue is not busy anymore, and still knows of the person's own files.
  const refusal = isOff ? null : await startStep(ctx, through, asked, step, buildOf(ctx, id), { begun, markedAround: markedAround(now) });
  if (isOff || refusal) await takeBack(ctx, { request: id, begun });
  if (refusal) throw refusal;
  return { ok: true, id };
}
