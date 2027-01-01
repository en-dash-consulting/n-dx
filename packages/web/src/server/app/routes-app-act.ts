/**
 * `POST /api/app/act/<name>`: what the desktop app's pages can ask this
 * project's server to do. Every answer is an `ActReply`.
 *
 * An act that edits the plan is one of `plan-acts.ts`, run while holding the
 * plan's lock on the workspace the request addressed. Everything that can
 * refuse it runs before the write, so a refused act has changed nothing. The
 * server's parsed copy is replaced before the answer goes out, so the next
 * read of the state has what was saved, or what the act was refused over.
 *
 * Building is in `build-acts.ts` and `build-stop.ts`: they start and end runs
 * the way the dashboard does, and hold no lock while they do.
 *
 * To add an act: its arguments in `act-args.ts`, a case in {@link perform},
 * and when it is possible in `state.ts`.
 *
 * @see ../../shared/app-contract.ts for the arguments and the replies
 * @module web/server/app/routes-app-act
 */

import { rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { APP_ACT_PATH } from "../../shared/index.js";
import type { ActReply, AppActs, WayOn } from "../../shared/index.js";
import { prdCopyPath, refreshPRDCache } from "../prd-io.js";
import { errorMessage, jsonResponse, readJsonObject } from "../response-utils.js";
import { resolveStore, withPrdModelTransaction } from "../rex-gateway.js";
import type { V2Tree } from "../rex-gateway.js";
import { appendLog } from "../routes-rex/rex-route-helpers.js";
import { stopsAskedIn } from "../run-slot.js";
import type { ServerContext } from "../types.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import { argsOf, isServed, type ServedAct } from "./act-args.js";
import { notInLine, planFor } from "./app-groups.js";
import { modelFor, type AskModelOptions } from "./ask-model.js";
import { buildNow, buildSaved, type Write } from "./build-acts.js";
import { stopBuild } from "./build-stop.js";
import { CantReadHere } from "./cant-read.js";
import { filesBack, filesFine } from "./file-acts.js";
import { prefixOf, type Through } from "./hub-link.js";
import { agree, buildSooner, saveDraft, sortInto, type PlanEdit } from "./plan-acts.js";
import { factsOf, readTyped } from "./read-request.js";
import { ActRefused, SEE_PENDING, saveAsItIs, type Refusal } from "./refusal.js";
import type { ReadPlan } from "./state.js";
import { stopTrying, tryIt } from "./try-acts.js";

export interface AppActOptions {
  broadcast?: WebSocketBroadcaster;
  /** The worktree's key as the hub knows it. Null or left out for the project's own folder. */
  workspace?: string | null;
  model?: AskModelOptions;
  /** How long to wait for the plan; rex's own default otherwise. */
  lock?: NonNullable<Parameters<typeof withPrdModelTransaction>[2]>["lock"];
}

/** Handle one act of the desktop app. Returns true if the request was handled. */
export async function handleAppActRoute(
  req: IncomingMessage, res: ServerResponse, ctx: ServerContext, options: AppActOptions = {},
): Promise<boolean> {
  const path = (req.url ?? "/").split("?")[0]!;
  if (req.method !== "POST" || !path.startsWith(APP_ACT_PATH)) return false;

  const name = path.slice(APP_ACT_PATH.length);
  const sent = await readJsonObject(req, res);
  const { broadcast, workspace = null } = options;
  const through: Through = { prefix: prefixOf(req), workspace, ...(broadcast ? { broadcast } : {}) };
  const { status, reply } = await answer(name, sent, ctx, through, options);
  jsonResponse(res, status, reply);
  return true;
}

interface Answer {
  status: number;
  reply: ActReply;
}

async function answer(name: string, sent: unknown, ctx: ServerContext, through: Through, options: AppActOptions): Promise<Answer> {
  if (!isServed(name)) return refusal(404, "This project's server can't do that yet.", [SEE_PENDING]);
  const checked = argsOf(name, sent);
  if ("refused" in checked) return refusal(400, checked.refused, [SEE_PENDING]);

  const again: WayOn = { label: "Try again", act: name, args: { ...checked.args } };
  try {
    // What runs can be stopped whatever became of the plan.
    if (name === "stop-trying") return { status: 200, reply: await stopTrying(ctx) };
    const act = { name, args: checked.args } as OneOf<ServedAct>;
    if (isBuildAct(act)) return { status: 200, reply: await performBuild(act, ctx, through, options) };
    const stops = stopsAskedIn(ctx), plan = (await planFor(ctx)).value;
    const unusable = planRefusal(plan, again);
    if (unusable) return { status: 409, reply: unusable };
    return { status: 200, reply: await perform(act as OneOf<PlanAct>, plan, ctx, through, options, stops) };
  } catch (err) {
    if (err instanceof ActRefused) return { status: err.status, reply: err.reply };
    const message = errorMessage(err);
    // Rex's words for a lock it could not get, which the dashboard's own routes answer 409 to.
    if (message.includes("Could not acquire PRD lock")) {
      return { status: 409, reply: { ok: false, needs: "busy", said: "A build is using this project's plan right now.", ways: [again] } };
    }
    console.error(`[app-act] ${name} failed: ${message}`);
    return refusal(500, "That did not work. Look at pending work before you try it again.", [SEE_PENDING, again]);
  }
}

function refusal(status: number, said: string, ways: WayOn[]): Answer {
  return { status, reply: { ok: false, said, ways } };
}

/** Nothing can be asked of a project whose plan is missing, old or unreadable. */
function planRefusal({ of, product }: ReadPlan, again: WayOn): Refusal | null {
  if (of === "plan") return null;
  const said = product.gaps?.[0]?.said ?? "This project's plan could not be read.";
  return { ok: false, said, ways: [of === "broken" ? again : { label: "About this project", open: "/about" }] };
}

/** What builds and what comes of it. Each says itself what is wrong with the plan, when that is in its way. */
type BuildAct = "build-now" | "carry-on" | "stop-build" | "files-back" | "files-fine";
type PlanAct = Exclude<ServedAct, "stop-trying" | BuildAct>;
type OneOf<Name extends ServedAct> = { [K in Name]: { name: K; args: AppActs[K] } }[Name];

const BUILD_ACTS: Record<BuildAct, true> = {
  "build-now": true, "carry-on": true, "stop-build": true, "files-back": true, "files-fine": true,
};
const isBuildAct = (act: OneOf<ServedAct>): act is OneOf<BuildAct> => Object.hasOwn(BUILD_ACTS, act.name);

async function performBuild(act: OneOf<BuildAct>, ctx: ServerContext, through: Through, options: AppActOptions): Promise<ActReply> {
  const write: Write = (edit) => writePlan(ctx, options, edit);
  switch (act.name) {
    case "build-now": return buildNow(ctx, through, act.args, write);
    // What was accepted for the last build is not taken for granted: when something is in the way, it is asked again.
    case "carry-on": return buildNow(ctx, through, { id: act.args.id }, write);
    case "stop-build": return stopBuild(ctx, through, act.args);
    case "files-back": return filesBack(ctx, through, act.args.id);
    case "files-fine": return filesFine(ctx, through, act.args.id);
  }
}

async function perform(
  act: OneOf<PlanAct>, plan: ReadPlan, ctx: ServerContext, through: Through, options: AppActOptions, stops: number,
): Promise<ActReply> {
  const write: Write = (edit) => writePlan(ctx, options, edit);
  switch (act.name) {
    case "read": {
      const ask = modelFor(ctx.projectDir, options.model);
      return { ok: true, reading: await readTyped(act.args, factsOf(plan), ask).catch(asRefusal(act.args)) };
    }
    case "save": {
      const { build, ...unbuilt } = act.args;
      const id = await write((tree, now) => saveDraft(tree, unbuilt, now));
      return build ? buildSaved(ctx, through, id, write) : { ok: true, id };
    }
    case "agree":
      return { ok: true, id: await write((tree) => agree(tree, act.args)) };
    case "sort-into":
      return { ok: true, id: await write((tree, now) => sortInto(tree, act.args, now)) };
    case "build-sooner": {
      const others = await notInLine(ctx, new Date());
      return { ok: true, id: await write((tree) => buildSooner(tree, act.args, others)) };
    }
    case "try-it":
      return tryIt(ctx, plan.requests, act.args, stops);
  }
}

/** The AI was not asked, since it can't be kept to the text here. The log has why; a person gets a way on. */
function asRefusal(args: AppActs["read"]): (err: unknown) => never {
  return (err) => {
    if (!(err instanceof CantReadHere)) throw err;
    console.warn(`[app-read] ${err.ai} was not asked: ${err.message}`);
    const said = `${err.ai} can't read requests on this computer yet. `
      + "You can save what you typed as it is, and agree on the details later.";
    throw new ActRefused(409, said, [saveAsItIs(args), SEE_PENDING]);
  };
}

/**
 * Write one edit of the plan, then let the state answer, the log and the open
 * dashboards have it. Once it is written the act is done, whatever fails after.
 */
async function writePlan(
  ctx: ServerContext, { broadcast, lock }: AppActOptions, edit: (tree: V2Tree, now: Date) => PlanEdit,
): Promise<string> {
  const now = new Date();
  const { result } = await withPrdModelTransaction(ctx.rexDir, (model) => {
    const { tree, id, log } = edit(model.tree, now);
    return { tree, result: { id, log, product: tree.product, unread: model.warnings.filter((w) => w.skipped).length } };
  }, { now: () => now, ...(lock ? { lock } : {}) }).catch(async (err: unknown) => {
    // The page may show an older plan than the one it was refused over, and its way on opens the newer.
    if (err instanceof ActRefused) await replaceCopy(ctx);
    throw err;
  });

  const { id, log, product, unread } = result;
  const timestamp = now.toISOString();
  await replaceCopy(ctx, { product, ...(unread > 0 ? { unread } : {}) });
  appendLog(ctx, { timestamp, event: log.event, itemId: id, detail: log.detail });
  broadcast?.({ type: "rex:prd-changed", timestamp });
  return id;
}

/** Replace the server's parsed copy of the plan with what its files hold now. `beside` is what the store does not read. */
async function replaceCopy({ rexDir }: ServerContext, beside: Partial<Parameters<typeof refreshPRDCache>[1]> = {}): Promise<void> {
  try {
    refreshPRDCache(rexDir, { ...await (await resolveStore(rexDir)).loadDocument(), ...beside });
  } catch (err) {
    console.warn(`[app-act] the plan could not be read back: ${errorMessage(err)}`);
    // Without the old copy, the next read of the state is from the plan's files.
    await rm(prdCopyPath(rexDir), { force: true }).catch(() => {});
  }
}
