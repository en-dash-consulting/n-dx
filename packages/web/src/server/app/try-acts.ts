/**
 * Opening the project's own app before deciding on a result: the acts `try-it`
 * and `stop-trying`, and what the project's record says about it (`tryIt`).
 *
 * What is started is the first command that serves the project, as this side
 * detected it. The act names a request and nothing that is run. It runs in the
 * slot the dashboard's run control uses (`run-slot.ts`), so an app started there
 * is the app here. A build in that slot is not.
 *
 * What the app wrote, the command, its folder and its exit code stay here: a
 * page is sent a local address, or a sentence of ours.
 *
 * @module web/server/app/try-acts
 */

import type { ActReply, AppActName, AppActs, TryIt, WayOn } from "../../shared/index.js";
import { detectCommands, type DetectedCommand } from "../run-command-detect.js";
import { runStatusOf, runStoppingIn, startRun, stopRun, stopsAskedIn, type RunCommandStatus } from "../run-slot.js";
import { isProjectRestricted } from "../trust-gate.js";
import type { ServerContext } from "../types.js";
import { ActRefused } from "./refusal.js";
import type { PlanRequests } from "./requests.js";

/** After this long without an address an app counts as running: it may have no page to open. */
const NO_ADDRESS_MS = 120_000;

/** An app that ended this soon over a taken port never ran, also when it said its address first. */
const RIGHT_AWAY_MS = 30_000;

/** Asking for the project's trust takes a tenth of a second, and the pages ask for the state every few. */
const ASK_AGAIN_MS = 10_000;

const SETTINGS = "This project comes with settings that let the AI do more than usual on this computer. "
  + "Look at them before anything is started.";

export interface TryingNow {
  tryIt?: TryIt;
  can: AppActName[];
}

/** What a workspace's app is doing, for the state answer. */
export class Trying {
  private asked: { at: number; startable: boolean } | undefined;

  get(ctx: ServerContext, now: number): TryingNow {
    const status = runStatusOf(ctx), isApp = status.kind === "run";
    // Whatever became of the folder's trust since, what runs can be stopped.
    if (status.running && isApp) return { tryIt: appOf(status, now), can: ["stop-trying"] };
    if (!this.startable(ctx, now)) return { can: [] };
    return { tryIt: isApp ? appOf(status, now) : { state: "stopped" }, can: ["try-it"] };
  }

  /** For the buttons alone. The act asks again itself. */
  private startable(ctx: ServerContext, now: number): boolean {
    if (!this.asked || Math.abs(now - this.asked.at) >= ASK_AGAIN_MS) {
      this.asked = { at: now, startable: commandOf(ctx) !== undefined && !isProjectRestricted(ctx.projectDir) };
    }
    return this.asked.startable;
  }
}

function commandOf(ctx: ServerContext): DetectedCommand | undefined {
  return detectCommands(ctx.projectDir).find((c) => c.kind === "run");
}

function appOf(status: Readonly<RunCommandStatus>, now: number): TryIt {
  const { running, startedAt, finishedAt, stopped, url, output } = status;
  if (running && url) return { state: "running", url };
  const ranFor = (running ? now : Date.parse(finishedAt ?? "")) - Date.parse(startedAt ?? "");
  const neverBound = ranFor < RIGHT_AWAY_MS && PORT_TAKEN.test(output);
  const ran = (url !== null && !neverBound) || ranFor >= NO_ADDRESS_MS;
  if (running) return { state: ran ? "running" : "starting" };
  return stopped ? { state: "stopped" } : { state: "failed", said: whyItEnded(status, ran) };
}

/** What a shell says of a program it can't find. npm on Windows passes on 1, with the words. */
const NOT_FOUND = /command not found|is not recognized as an internal or external command/i;
const NOT_FOUND_CODES: ReadonlyArray<number | null> = [127, 9009];
/** Not "Port 3000 is in use, trying another one": that app goes on. */
const PORT_TAKEN = /EADDRINUSE|address already in use|port \d+ is already |already running on port/i;

function whyItEnded({ error, exitCode, output }: Readonly<RunCommandStatus>, ran: boolean): string {
  if (ran) return "It ran for a while and then ended by itself.";
  if (error?.startsWith("Could not start")) return "It could not be started.";
  if (error?.startsWith("Could not run") || NOT_FOUND_CODES.includes(exitCode) || NOT_FOUND.test(output)) {
    return "The program that starts it isn't on this computer.";
  }
  if (PORT_TAKEN.test(output)) return "Something else uses its port.";
  return "It ended before it could be opened.";
}

/**
 * Start the project's own app. Done already while it runs; while it is being
 * stopped, once that is over. `stops` is how many stops had been asked for when
 * it was pressed: after a later one nothing is started, and that is no refusal.
 */
export async function tryIt(
  ctx: ServerContext, { requests }: PlanRequests, args: AppActs["try-it"], stops = stopsAskedIn(ctx),
): Promise<ActReply> {
  const again: WayOn = { label: "Try again", act: "try-it", args };
  if (!requests.some((r) => r.node.id === args.id)) throw new ActRefused(404, "This request is not in the plan anymore.");
  for (;;) {
    if (stopsAskedIn(ctx) !== stops) return { ok: true };
    // Asked again after every wait: from here to the start nothing is waited for.
    if (isProjectRestricted(ctx.projectDir)) {
      throw new ActRefused(409, SETTINGS, [{ label: "See what they allow", open: "/trust" }], { needs: "trust" });
    }
    const stopping = runStoppingIn(ctx);
    if (!stopping) break;
    if (!await stopping && stopsAskedIn(ctx) === stops) {
      throw new ActRefused(409, "What was running could not be stopped, so your app wasn't started again.", [again]);
    }
  }
  const status = runStatusOf(ctx);
  if (status.running && status.kind === "run") return { ok: true };
  if (status.running) {
    const said = "The dashboard is running something else in this project. Your app can start when that is done.";
    throw new ActRefused(409, said, [again], { needs: "busy" });
  }
  const command = commandOf(ctx);
  if (!command) throw new ActRefused(409, "This project doesn't say how its app is started.");
  startRun(ctx, command);
  return { ok: true };
}

/** Stop the app, whoever started it. Answers once everything it started is gone. */
export async function stopTrying(ctx: ServerContext): Promise<ActReply> {
  // A build the dashboard started is not the app.
  if (await stopRun(ctx, "run")) return { ok: true };
  throw new ActRefused(409, "Part of your app is still running and could not be stopped.", [
    { label: "Try again", act: "stop-trying", args: {} },
  ]);
}
