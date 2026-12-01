/**
 * Tracker sync, executed by the project server: queued ndx events through the
 * rules (rules.ts) into the activity log (activity-log.ts), and the calls a
 * rule that is `on` makes through the project's own connection service.
 *
 * The hub only keeps time: it POSTs `/api/tracker/sync/tick`, which runs
 * {@link runTrackerSyncTick} over the events queued since the last tick.
 *
 * - An event whose request id the log has settled (ok, duplicate, refused,
 *   card) is never planned again, so a refused call is not retried, with the
 *   same arguments or other ones.
 * - A move that is a card only because a fact was missing carries its event
 *   on the card (`replay`), and each tick plans it again while the card
 *   waits: once the fact is supplied (trackerSync settings), the move is made
 *   once and its result closes the card. Approving the card with the fact in
 *   its form makes the move the same way. A stale card is not replayed, so a
 *   late fact never moves the item back; it waits for a person. A card is
 *   stale once the log has moved past it (any later move or blocked entry
 *   for the same item, whatever its result), once the work item's cached
 *   state (item-state.ts) is no longer the one it recorded when raised
 *   (`itemState`), or once it is older than {@link MAX_REPLAY_CARD_AGE_MS}.
 * - A create or duplicate reply is confirmed with the profile's read tool
 *   before it is logged.
 * - An approved create links the change to the work item it made, so the
 *   move rules that follow find it.
 * - A refusal logs its problems list as the tracker gave it.
 * - An unreachable connection, or one that needs sign-in, logs that and keeps
 *   the event queued for the next tick, unchanged.
 * - Last, a tick given the linked work items (`linkedRefs`) reads the current
 *   state of at most `trackerSync.stateReadsPerTick` of them, oldest read
 *   first, into the cache Open changes rows show (item-state.ts).
 *
 * See docs/architecture/sidecar-connections.md.
 */

import { McpError, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SidecarCallProblem } from "../../shared/index.js";
import { ConnectionUnavailableError, type ConnectionService } from "../connections/connection-service.js";
import { errorMessage } from "../response-utils.js";
import { callProblems, IDEMPOTENCY_KEY_PROPERTIES, resultData } from "../sidecar/external-call.js";
import { appendTrackerActivity, pendingCards, readTrackerActivity, SETTLED_RESULTS, type TrackerActivityEntry, type TrackerResult } from "./activity-log.js";
import { planTrackerEvent, type PlannedCall, type TrackerEventRecord } from "./rules.js";
import { readTrackerItemStates, refreshTrackerItemStates, type CachedItemState } from "./item-state.js";
import { changeItemLink } from "./item-links.js";
import { normalizeWorkRef } from "./link-refs.js";
import { checkServerProfile, loadServerProfile, trackerItemIdOfRef, trackerItemUrl, type ProfileOptions, type ServerProfile, type TrackerMapping } from "./server-profiles.js";
import { loadTrackerSync, type TrackerSyncConfig } from "./sync-config.js";
import { isRecord } from "../../shared/index.js";

/** The connection service calls sync makes. */
export type TrackerSyncService = Pick<ConnectionService, "callTool" | "listTools" | "callContext">;

export interface TrackerSyncOptions {
  projectDir: string;
  service: TrackerSyncService;
  /** The clock for `at` (tests). */
  now?: () => Date;
  /** Where user profiles are read from (tests). */
  profiles?: ProfileOptions;
  /** The work refs whose current state a tick reads (the open changes' links); none read without it. */
  linkedRefs?: () => Promise<readonly string[]>;
}

export type TrackerTickResult =
  /** The project declares no sync settings; the queue is dropped. */
  | { state: "off" }
  /** The settings or the profile cannot be used; the queue is kept. */
  | { state: "invalid"; problems: string[] }
  /** `statesRead`: how many linked work items' states the tick read. */
  | { state: "ran"; entries: TrackerActivityEntry[]; queued: number; statesRead: number };

/** The most events a project holds between ticks; the oldest give way. */
export const MAX_QUEUED_EVENTS = 500;

/**
 * How old a waiting move card may be and still be replayed: 30 days. Wide on
 * purpose: a backstop for what the log and the state cache cannot see (an
 * event whose rule is off logs nothing, and a closed change's item is no
 * longer read), not a deadline for supplying a fact.
 */
export const MAX_REPLAY_CARD_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const queues = new Map<string, TrackerEventRecord[]>();

/** Queue `record` for `projectDir`'s next tick. */
export function enqueueTrackerEvent(projectDir: string, record: TrackerEventRecord): void {
  const queue = queues.get(projectDir) ?? [];
  queue.push(record);
  if (queue.length > MAX_QUEUED_EVENTS) queue.splice(0, queue.length - MAX_QUEUED_EVENTS);
  queues.set(projectDir, queue);
}

/** The events waiting for `projectDir`'s next tick, oldest first. */
export function queuedTrackerEvents(projectDir: string): readonly TrackerEventRecord[] {
  return [...(queues.get(projectDir) ?? [])];
}

function takeQueue(projectDir: string): TrackerEventRecord[] {
  const queue = queues.get(projectDir) ?? [];
  queues.delete(projectDir);
  return queue;
}

/** Put events back ahead of any queued meanwhile. */
function requeue(projectDir: string, records: TrackerEventRecord[]): void {
  if (records.length === 0) return;
  const queued = queues.get(projectDir) ?? [];
  queues.set(projectDir, [...records, ...queued].slice(-MAX_QUEUED_EVENTS));
}

type Outcome = {
  result: TrackerResult;
  problems?: SidecarCallProblem[];
  /** The work item a create or duplicate reply named, once a read confirmed it. */
  workItemId?: string;
};

/** A tool result's text, for a refusal that carries no problems list. */
function resultText(result: CallToolResult): string {
  return (result.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

/** Whether a reply says the tracker already holds this request. */
function isDuplicateReply(data: unknown): boolean {
  return isRecord(data) && (data.duplicate === true || (typeof data.error === "string" && /^duplicate/i.test(data.error)));
}

function unavailable(err: ConnectionUnavailableError): Outcome {
  return { result: err.status.state === "needs-sign-in" ? "needs-sign-in" : "unavailable", problems: [{ message: err.message }] };
}

/** `service.callTool`, with a connection failure or a protocol error as an outcome. */
async function call(
  service: TrackerSyncService,
  connection: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ reply: CallToolResult } | { outcome: Outcome }> {
  try {
    return { reply: await service.callTool(connection, tool, args) };
  } catch (err) {
    if (err instanceof ConnectionUnavailableError) return { outcome: unavailable(err) };
    // The server answered, but not with a result: a refusal of these arguments.
    if (err instanceof McpError) return { outcome: { result: "refused", problems: [{ message: errorMessage(err) }] } };
    throw err;
  }
}

/**
 * Make `planned` on `connection` and say what became of it. A create reply,
 * and any duplicate reply, is confirmed with `mapping.readTool` on the work
 * item it names before it counts.
 */
export async function executeTrackerCall(
  service: TrackerSyncService,
  connection: string,
  mapping: TrackerMapping,
  planned: PlannedCall,
): Promise<Outcome> {
  const made = await call(service, connection, planned.tool, planned.args);
  if ("outcome" in made) return made.outcome;
  const result = made.reply;
  const data = resultData(result);
  const duplicate = isDuplicateReply(data);
  if (result.isError && !duplicate) {
    const problems = callProblems(result);
    return { result: "refused", problems: problems.length > 0 ? problems : [{ message: resultText(result) || "the tracker refused the call" }] };
  }

  const created = planned.tool === mapping.createTool;
  if (!created && !duplicate) return { result: "ok" };
  const replied = isRecord(data) ? (data[mapping.itemIdProperty] ?? data.id) : undefined;
  const itemId = created ? replied : planned.args[mapping.itemIdProperty];
  const outcome: TrackerResult = duplicate ? "duplicate" : "ok";
  if (typeof itemId !== "string" || itemId === "") {
    return { result: "refused", problems: [{ message: `the ${outcome} reply names no work item to confirm with ${mapping.readTool}` }] };
  }
  const read = await call(service, connection, mapping.readTool, { [mapping.itemIdProperty]: itemId });
  if ("outcome" in read) return read.outcome;
  if (read.reply.isError) {
    return { result: "refused", problems: [{ message: `${mapping.readTool} could not confirm ${itemId}: ${resultText(read.reply)}` }] };
  }
  return { result: outcome, workItemId: itemId };
}

interface Ready {
  config: TrackerSyncConfig;
  mapping: TrackerMapping;
  profile: ServerProfile;
}

/** The settings and the profile's mapping, or why sync cannot run. */
function prepare(options: TrackerSyncOptions): Ready | Exclude<TrackerTickResult, { state: "ran" }> {
  const config = loadTrackerSync(options.projectDir);
  if (!config) return { state: "off" };
  if ("problems" in config) return { state: "invalid", problems: config.problems };
  const context = options.service.callContext(config.connection);
  if (!context) return { state: "invalid", problems: [`trackerSync.connection names ${config.connection}, which is not a connection`] };
  const name = config.profile ?? context.profile;
  if (!name) return { state: "invalid", problems: [`connection ${config.connection} names no server profile, and trackerSync.profile is unset`] };
  const profile = loadServerProfile(name, options.profiles);
  if ("problems" in profile) return { state: "invalid", problems: profile.problems };
  if (!profile.tracker) return { state: "invalid", problems: [`profile ${name} maps no tracker`] };
  return { config, mapping: profile.tracker, profile };
}

/** The sync settings and profile mapping behind `options`, or why sync cannot run. */
export const prepareTrackerSync = prepare;

export type RaiseCardResult =
  | { ok: true; requestId: string; entry: TrackerActivityEntry }
  | { ok: false; status: 409 | 422; error: string };

/**
 * Raise the create card for `record`, the way a captured change raises one,
 * for a person who asked for it. Makes no tracker call and writes no PRD: the
 * card waits in the log until it is approved. The create rule is a card
 * whatever its mode, so an `off` rule does not stop an explicit request.
 * Raising again re-raises a dismissed card; a card already waiting is
 * returned as is, and a request the log has made (ok or duplicate) is refused.
 */
export function raiseCreateCard(options: TrackerSyncOptions, record: TrackerEventRecord): RaiseCardResult {
  const ready = prepare(options);
  if ("state" in ready) {
    return { ok: false, status: 422, error: ready.state === "invalid" ? ready.problems.join("; ") : "tracker sync is not configured" };
  }
  const config = { ...ready.config, rules: { ...ready.config.rules, [record.event]: "on" as const } };
  const plan = planTrackerEvent(record, config, ready.mapping, ready.profile.label);
  if (plan.action === "skip") return { ok: false, status: 409, error: plan.reason };
  const logged = readTrackerActivity(options.projectDir).filter((e) => e.requestId === plan.requestId);
  const waiting = pendingCards(logged)[0];
  if (waiting) return { ok: true, requestId: plan.requestId, entry: waiting };
  if (logged.some((e) => e.result === "ok" || e.result === "duplicate")) {
    return { ok: false, status: 409, error: `${record.rexId} already has a work item created in the tracker` };
  }
  const entry: TrackerActivityEntry = {
    at: (options.now ?? (() => new Date()))().toISOString(),
    event: record.event,
    rexId: record.rexId,
    rule: plan.rule,
    mode: plan.mode,
    requestId: plan.requestId,
    call: plan.call,
    result: "card",
    ...(plan.missing && { problems: plan.missing.map((message) => ({ message })) }),
  };
  appendTrackerActivity(options.projectDir, entry);
  return { ok: true, requestId: plan.requestId, entry };
}

/** Each project's tick in progress; the next waits for it. */
const ticking = new Map<string, Promise<TrackerTickResult>>();

/**
 * Run every queued event through the rules: log what each plans, and make
 * the calls whose rule is on. Returns the entries this tick logged.
 *
 * One tick per project at a time: a second waits for the first, so it reads
 * the log the first wrote and never re-plans an event the first settled
 * (a refusal included) while that call was in flight.
 */
export function runTrackerSyncTick(options: TrackerSyncOptions): Promise<TrackerTickResult> {
  const { projectDir } = options;
  const prior = ticking.get(projectDir);
  // The prior tick's own caller handles its failure; this one only waits for it to settle.
  const run = prior ? prior.then(() => tickOnce(options), () => tickOnce(options)) : tickOnce(options);
  ticking.set(projectDir, run);
  const forget = () => {
    if (ticking.get(projectDir) === run) ticking.delete(projectDir);
  };
  run.then(forget, forget);
  return run;
}

/** Whether `result` means the connection could not be used, so the event stays queued. */
const isUnreachable = (result: TrackerResult): boolean => result === "unavailable" || result === "needs-sign-in";

/**
 * The cached state of the work item `ref` names, or null when none is cached.
 * Matched by the ref, else by the work item id it names, so two spellings of
 * one item's link agree.
 */
function cachedStateOf(cached: Readonly<Record<string, CachedItemState>>, mapping: TrackerMapping, ref: string): string | null {
  const exact = cached[ref]?.state;
  if (exact !== undefined) return exact;
  const id = trackerItemIdOfRef(mapping, ref);
  for (const [key, item] of Object.entries(cached)) if (item.state !== undefined && trackerItemIdOfRef(mapping, key) === id) return item.state;
  return null;
}

async function tickOnce(options: TrackerSyncOptions): Promise<TrackerTickResult> {
  const { projectDir, service } = options;
  const ready = prepare(options);
  if ("state" in ready) {
    if (ready.state === "off") takeQueue(projectDir);
    return ready;
  }
  const { config, mapping, profile } = ready;
  const now = options.now ?? (() => new Date());
  const logged = readTrackerActivity(projectDir);
  const settled = new Set(logged.filter((e) => SETTLED_RESULTS.has(e.result)).map((e) => e.requestId));
  // The last result per request id: an event that stays unreachable tick after
  // tick is logged once, not once per tick.
  const last = new Map(logged.map((e) => [e.requestId, e.result]));
  // As of the tick's start: a card raised this tick records it, and a waiting one is checked against it.
  const cachedStates = readTrackerItemStates(projectDir, config.connection);
  const pending = takeQueue(projectDir);
  const kept: TrackerEventRecord[] = [];
  const entries: TrackerActivityEntry[] = [];
  let profileProblems: string[] | undefined;

  /**
   * Plan `record` and log what it plans, making the call when its rule is on.
   * A replay is the event of the waiting card `replayOf`: it runs only once
   * nothing is missing, and that settled card does not stop it.
   */
  const run = async (record: TrackerEventRecord, replayOf?: string): Promise<void> => {
    const plan = planTrackerEvent(record, config, mapping, profile.label);
    if (plan.action === "skip") return;
    // A replay whose request id moved (trackerSync.project changed) would never close its card.
    if (replayOf ? plan.action === "card" || plan.requestId !== replayOf : settled.has(plan.requestId)) return;
    let outcome: Outcome;
    if (plan.action !== "call") {
      outcome = { result: plan.action, ...(plan.missing && { problems: plan.missing.map((message) => ({ message })) }) };
    } else {
      // Checked once per tick, before the first call: a profile that no
      // longer fits its server makes no call.
      if (profileProblems === undefined) {
        const tools = await service.listTools([config.connection]);
        profileProblems = tools.length > 0 ? checkServerProfile(profile, tools) : [];
      }
      outcome = profileProblems.length > 0
        ? { result: "unavailable", problems: profileProblems.map((message) => ({ message })) }
        : await executeTrackerCall(service, config.connection, mapping, plan.call);
    }
    // A move that waits only on a fact is planned again each tick (see the
    // header), while its work item's cached state is still the one recorded here.
    const replayable = outcome.result === "card" && plan.rule === "move" && plan.missing !== undefined;
    const entry: TrackerActivityEntry = {
      at: now().toISOString(),
      event: record.event,
      rexId: record.rexId,
      rule: plan.rule,
      mode: plan.mode,
      requestId: plan.requestId,
      call: plan.call,
      result: outcome.result,
      ...(outcome.problems && { problems: outcome.problems }),
      ...(replayable && { replay: record, itemState: cachedStateOf(cachedStates, mapping, record.ref!) }),
    };
    if (!(isUnreachable(outcome.result) && last.get(plan.requestId) === outcome.result)) {
      appendTrackerActivity(projectDir, entry);
      entries.push(entry);
      last.set(plan.requestId, outcome.result);
    }
    if (SETTLED_RESULTS.has(outcome.result)) settled.add(plan.requestId);
    // A replay stays waiting on its card, not in the queue.
    if (isUnreachable(outcome.result) && !replayOf) kept.push(record);
  };

  /**
   * Whether the waiting card is stale, so a late fact must not replay it:
   * - the log holds a later status event for its item (a move or blocked
   *   rule, another request id), whatever that entry's result: a call ndx
   *   made, a dry-run `would`, another card, an unreachable try. Replaying it
   *   would move the item back past that event, and replaying an older card
   *   ahead of a newer one would leave the newer one stale;
   * - its work item's cached state is not the one the card recorded (a card
   *   from before `itemState` was recorded skips this check): something the
   *   log cannot show moved it, such as a person, or an event whose rule is
   *   off, which logs nothing;
   * - it is older than {@link MAX_REPLAY_CARD_AGE_MS}.
   */
  const stale = (card: TrackerActivityEntry): boolean => {
    const at = logged.indexOf(card);
    if (logged.some((e, i) => i > at && e.rexId === card.rexId && e.rule !== "create" && e.requestId !== card.requestId)) return true;
    if (card.itemState !== undefined && card.replay?.ref && cachedStateOf(cachedStates, mapping, card.replay.ref) !== card.itemState) return true;
    const raised = Date.parse(card.at);
    return !Number.isFinite(raised) || now().getTime() - raised > MAX_REPLAY_CARD_AGE_MS;
  };

  try {
    for (const card of pendingCards(logged)) if (card.replay && !stale(card)) await run(card.replay, card.requestId);
    while (pending.length > 0) {
      await run(pending[0]);
      pending.shift();
    }
  } finally {
    // Whatever was not finished, an unexpected error included, waits for the next tick.
    requeue(projectDir, [...kept, ...pending]);
  }
  const statesRead = options.linkedRefs
    ? await refreshTrackerItemStates({ projectDir, service, connection: config.connection, mapping, now }, await options.linkedRefs(), config.stateReadsPerTick)
    : 0;
  return { state: "ran", entries, queued: queuedTrackerEvents(projectDir).length, statesRead };
}

export interface CardDecisionOptions extends TrackerSyncOptions {
  /** The PRD an approved create links its change in. */
  rexDir: string;
}

export type CardDecision =
  | { action: "dismiss" }
  /** `args`: the operator's edited arguments; the call's idempotency key stays as planned. */
  | { action: "approve"; args: Record<string, unknown> };

export type CardDecisionResult =
  | { ok: true; entry: TrackerActivityEntry }
  | { ok: false; status: 409 | 422; error: string };

/** Each project's card decision in progress; the next waits for it. */
const deciding = new Map<string, Promise<unknown>>();

/**
 * Decide the waiting card `requestId`: dismiss it, or make its call with the
 * operator's arguments and record what became of it. The entry written closes
 * the card, so a second approval finds none. An approved create the tracker
 * confirms links the change to its new work item; a link that cannot be
 * written still records the entry, its problems naming the failure. A call that finds the connection
 * unreachable is logged and leaves the card waiting. Decisions for a project
 * run one at a time, so a double click makes one call.
 */
export function decideTrackerCard(options: CardDecisionOptions, requestId: string, decision: CardDecision): Promise<CardDecisionResult> {
  const { projectDir } = options;
  const prior = deciding.get(projectDir) ?? Promise.resolve();
  const run = prior.then(() => decideOnce(options, requestId, decision), () => decideOnce(options, requestId, decision));
  deciding.set(projectDir, run);
  const forget = () => {
    if (deciding.get(projectDir) === run) deciding.delete(projectDir);
  };
  run.then(forget, forget);
  return run;
}

async function decideOnce(options: CardDecisionOptions, requestId: string, decision: CardDecision): Promise<CardDecisionResult> {
  const { projectDir, service } = options;
  const card = pendingCards(readTrackerActivity(projectDir)).find((e) => e.requestId === requestId);
  if (!card) return { ok: false, status: 409, error: `${requestId} is not a card waiting for a decision` };
  const now = options.now ?? (() => new Date());
  const base = { at: now().toISOString(), event: card.event, rexId: card.rexId, rule: card.rule, mode: card.mode, requestId };
  let entry: TrackerActivityEntry;
  if (decision.action === "dismiss") {
    entry = { ...base, call: card.call, result: "dismissed" };
  } else {
    const ready = prepare(options);
    if ("state" in ready) {
      return { ok: false, status: 422, error: ready.state === "invalid" ? ready.problems.join("; ") : "tracker sync is not configured" };
    }
    // The key that makes the call idempotent is the planned one, whatever the form sent.
    const call: PlannedCall = { tool: card.call.tool, args: { ...decision.args } };
    for (const key of IDEMPOTENCY_KEY_PROPERTIES) if (key in card.call.args) call.args[key] = card.call.args[key];
    const outcome = await executeTrackerCall(service, ready.config.connection, ready.mapping, call);
    entry = { ...base, call, result: outcome.result, ...(outcome.problems && { problems: outcome.problems }) };
    if (outcome.workItemId && call.tool === ready.mapping.createTool) {
      entry.workItemId = outcome.workItemId;
      // An opaque id is no work ref; the profile's template turns it into one.
      const ref = normalizeWorkRef(outcome.workItemId) ?? trackerItemUrl(ready.mapping, outcome.workItemId) ?? outcome.workItemId;
      const linked = await changeItemLink(options.rexDir, card.rexId, ref, "link");
      if (!linked.ok) {
        entry.problems = [...(entry.problems ?? []), { message: `created ${outcome.workItemId}, but could not link ${card.rexId} to it: ${linked.error}` }];
      }
    }
  }
  appendTrackerActivity(projectDir, entry);
  return { ok: true, entry };
}
