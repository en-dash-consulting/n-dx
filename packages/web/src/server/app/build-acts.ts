/**
 * The act `build-now`, and `carry-on`, which is the same without anything
 * accepted before: both go on at the first unfinished step.
 *
 * Everything that would refuse the start is asked first, so a refusal has
 * changed nothing. The project's trust comes before all of it, and neither it
 * nor changed settings are ever accepted here. `without` is for this build only
 * and saved nowhere.
 *
 * @module web/server/app/build-acts
 */

import type { ActReply, AppActs } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import type { V2Tree } from "../rex-gateway.js";
import { isProjectRestricted } from "../trust-gate.js";
import type { ServerContext } from "../types.js";
import { aheadRefusal, routeRefusal } from "./build-check.js";
import { inTheWay, nextStep, notBuildable, retry, wanted, type Wanted } from "./build-folder.js";
import { builtAlready, busyWith, lastTryInFolder, notStarted, restricted } from "./build-refusals.js";
import { finishHalfDone, startStep } from "./build-start.js";
import { buildOf, isBusy, type Build } from "./build-store.js";
import { waitingHere, type Through } from "./hub-link.js";
import type { PlanEdit } from "./plan-acts.js";
import { ActRefused } from "./refusal.js";

/** Writes one edit of the plan. */
export type Write = (edit: (tree: V2Tree, now: Date) => PlanEdit) => Promise<string>;

/** What a folder is being asked to build, from the press until it is refused or started. */
const pressed = new Map<string, { id: string; answer: Promise<ActReply> }>();

export async function buildNow(ctx: ServerContext, through: Through, args: AppActs["build-now"], write: Write): Promise<ActReply> {
  if (isProjectRestricted(ctx.projectDir)) throw restricted();
  const now = await wanted(ctx, args);
  if (now instanceof ActRefused) throw now;
  const cant = notBuildable(now);
  if (cant) throw cant;

  const { id } = now.asked, other = pressed.get(ctx.projectDir);
  if (other) {
    // Pressing twice is not a mistake: the second press gets the first one's answer.
    if (other.id === id) return other.answer;
    throw busyWith(now.asked, now.asked.requestOf(other.id) ?? null);
  }
  const answer = build(ctx, through, now, write).finally(() => pressed.delete(ctx.projectDir));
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
    throw new ActRefused(status, reply.said, reply.ways, { ...(reply.needs ? { needs: reply.needs } : {}), id });
  }
}

async function build(ctx: ServerContext, through: Through, now: Wanted, write: Write): Promise<ActReply> {
  const { asked } = now, { id } = asked;
  const known = buildOf(ctx, id);
  if (known && isBusy(known) && await isGoingOn(ctx, known)) return { ok: true, id };
  const previous = known && !isBusy(known) ? known : undefined;

  const next = nextStep(now);
  if (next.of === "built") throw builtAlready(id);
  const busy = await inTheWay(ctx, through, now, next.of === "step" ? next.id : undefined);
  if (busy) throw busy;
  if (previous?.stillInFolder) throw lastTryInFolder(id);
  const half = await finishHalfDone(ctx, asked);
  if (half) throw half;
  if (next.of === "waits") throw next.refusal;

  // A step that failed too often is refused by the route until it is pending again, which is written last.
  const isRetry = next.status === "failing";
  const refused = (isRetry ? null : await routeRefusal(ctx, asked, next.id)) ?? await aheadRefusal(ctx, asked, next.id);
  if (refused) throw refused;
  if (isRetry) await write((tree) => retry(tree, id, next.id));
  const refusal = await startStep(ctx, through, asked, next.id, previous);
  if (refusal) throw refusal;
  return { ok: true, id };
}

/** Whether a build we know of is still coming. One that waited can have been taken out of the queue by somebody else. */
async function isGoingOn(ctx: ServerContext, known: Build): Promise<boolean> {
  if (known.phase !== "waiting") return true;
  const waiting = await waitingHere(known);
  if (waiting === null || waiting.includes(known.step)) return true;
  // It may be starting this very moment.
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const now = buildOf(ctx, known.request);
  return now !== undefined && isBusy(now) && now.phase !== "waiting";
}
