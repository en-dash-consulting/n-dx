/**
 * The one command of the project's own that runs in a workspace: the slot it
 * runs in, starting it, and ending it with everything it started.
 *
 * The dashboard's run control (`routes-run-commands.ts`) and the desktop app's
 * "Start it" (`app/try-acts.ts`) both use this slot, so an app that one started
 * is the app the other shows and stops. Both ask for the project's trust
 * themselves, before they start anything.
 *
 * The command runs under a small program of ours, which ends it when this
 * server is gone however that went. Why, and what it can't find: `run-keeper.ts`.
 *
 * ## Why a run has no timeout
 *
 * A dev server is supposed to stay up. Build commands finish on their own and
 * get a ceiling; `kind: "run"` entries get none and end when the process ends
 * or somebody stops them.
 *
 * @module web/server/run-slot
 */

import { fileURLToPath } from "node:url";
import { spawnCli } from "@n-dx/llm-client";
import { errorMessage } from "./response-utils.js";
import { AddressListener } from "./run-address.js";
import type { DetectedCommand } from "./run-command-detect.js";
import { endGroup } from "./run-group.js";
import { noteReader, type KeeperNote } from "./run-notes.js";
import type { ServerContext } from "./types.js";
import { WorkspaceScoped } from "./workspace-scoped.js";

/** How much of a process's output is kept for the panel. */
const MAX_OUTPUT_BYTES = 20_000;

/** Ceiling for a command that is supposed to finish. */
const BUILD_TIMEOUT_MS = 600_000;

/** Longer than the keeper takes to ask, wait, force and wait again. */
const STOP_WITHIN_MS = 25_000;

/** The built program: under tests this module is in `src/`, which node can't run. */
const KEEPER = fileURLToPath(new URL("../../dist/server/run-keeper.js", import.meta.url));

export interface RunCommandStatus {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** Id of the command this job is, or was last, running. */
  commandId: string | null;
  label: string | null;
  kind: "run" | "build" | null;
  /** Tail of combined stdout and stderr. */
  output: string;
  exitCode: number | null;
  error: string | null;
  /** True when the last run ended because an operator pressed Stop. */
  stopped: boolean;
  /** Localhost URL the process advertised, once it has advertised one. */
  url: string | null;
}

interface RunSlot {
  status: RunCommandStatus;
  /** Begins to end what runs, which is answered through {@link answer}. Null while nothing runs. */
  end: (() => void) | null;
  stopRequested: boolean;
  /** How many stops were asked for, whether or not anything ran. */
  stopsAsked: number;
  /** Set while it is being stopped: whether everything is gone. */
  stopping: Promise<boolean> | null;
  /** Answers {@link stopping}. */
  answer: ((gone: boolean) => void) | null;
}

type Where = Pick<ServerContext, "workspace" | "projectDir">;

const IDLE: Readonly<RunCommandStatus> = {
  running: false,
  startedAt: null,
  finishedAt: null,
  commandId: null,
  label: null,
  kind: null,
  output: "",
  exitCode: null,
  error: null,
  stopped: false,
  url: null,
};

// One run per workspace: worktree A's dev server must not block or report in
// worktree B, matching how every other job on this surface is scoped.
const slots = new WorkspaceScoped<RunSlot>(() => (
  { status: { ...IDLE }, end: null, stopRequested: false, stopsAsked: 0, stopping: null, answer: null }
));

/**
 * Add a chunk to the kept output, dropping the oldest text past `max`. The
 * cut lands on a line start: mid-line it could split a colour code and leave
 * its tail to be shown as text.
 */
export function appendOutput(kept: string, chunk: string, max = MAX_OUTPUT_BYTES): string {
  const combined = kept + chunk;
  if (combined.length <= max) return combined;
  return combined.slice(-max).replace(/^[^\n]*\n/, "");
}

/** What runs in the workspace, or ran there last. */
export function runStatusOf(ctx: Where): Readonly<RunCommandStatus> {
  return slots.peek(ctx)?.status ?? IDLE;
}

/** The stop that is under way in the workspace, or null. */
export function runStoppingIn(ctx: Where): Promise<boolean> | null {
  return slots.peek(ctx)?.stopping ?? null;
}

/** How many stops were asked for in the workspace. When it grows while a start waits, that start is called off. */
export function stopsAskedIn(ctx: Where): number {
  return slots.peek(ctx)?.stopsAsked ?? 0;
}

/**
 * Start `command`, exactly as it was detected. Null, and nothing is started, while something runs.
 * When the start itself goes wrong, what comes back isn't running and has the reason.
 */
export function startRun(ctx: Where, command: DetectedCommand): Readonly<RunCommandStatus> | null {
  const slot = slots.get(ctx);
  if (slot.status.running) return null;
  const status: RunCommandStatus = {
    ...IDLE, running: true, startedAt: new Date().toISOString(), commandId: command.id, label: command.label, kind: command.kind,
  };
  slot.status = status;
  slot.stopRequested = false;

  /** How the keeper said it ended. */
  let over: Extract<KeeperNote, { ended: unknown } | { error: string }> | undefined;
  let pid: number | undefined;
  // The first address counts: a later line echoing a different port should
  // not move a link the user may already have open.
  const found = (url: string): void => { status.url ??= url; };
  // One for each stream: a line on one can arrive in the middle of a line on the other.
  const out = new AddressListener(found), err = new AddressListener(found);
  const hear = (note: KeeperNote): void => {
    if ("pid" in note) pid = note.pid;
    else if ("left" in note) slot.answer?.(false);
    else if ("said" in note) {
      status.output = appendOutput(status.output, note.said);
      if (!status.url) (note.err ? err : out).hear(note.said);
    } else over = note;
  };

  /** Said when the keeper itself didn't start, which tells nothing about the command. */
  const neverStarted = (err: unknown): string => `Could not start ${command.label}: ${errorMessage(err)}`;
  let keeper: ReturnType<typeof spawnCli>;
  try {
    keeper = spawnCli(process.execPath, [KEEPER, command.kind, command.bin, ...command.args], {
      cwd: ctx.projectDir,
      stdio: ["pipe", "pipe", "inherit"],
      // Out of this server's process group: a signal that kills the whole group must leave it to end the command.
      treeKill: true,
    });
  } catch (err) {
    // Nothing runs, so the slot is free for the next start.
    return Object.assign(status, { running: false, finishedAt: new Date().toISOString(), error: neverStarted(err) });
  }
  /** The keeper itself was ended, so what the command started is this side's to end. */
  let keeperGone = false, ending = false;
  slot.end = () => {
    if (keeperGone) void endLeft();
    else keeper.stdin?.write("stop\n");
  };

  // Only a command that is meant to finish gets a ceiling; a run serves until
  // it is stopped.
  const buildTimer = command.kind === "build"
    ? setTimeout(() => {
        status.error = `Timed out after ${Math.round(BUILD_TIMEOUT_MS / 1000)}s`;
        void stopSlot(slot);
      }, BUILD_TIMEOUT_MS)
    : undefined;

  const settle = (exitCode: number | null, notStarted: string | null): void => {
    clearTimeout(buildTimer);
    if (!status.running) return;
    out.end();
    err.end();
    const wasStopped = slot.stopRequested;
    status.running = false;
    status.finishedAt = new Date().toISOString();
    status.exitCode = exitCode;
    status.stopped = wasStopped && !status.error;
    if (notStarted !== null) {
      status.error = notStarted;
    } else if (!status.error && !wasStopped && exitCode !== 0) {
      // A stop is a normal outcome, not a failure, even though the process
      // was killed and exits non-zero.
      status.error = `Exited with code ${exitCode ?? "unknown"}`;
    }
    slot.end = null;
    slot.stopRequested = false;
    slot.answer?.(true);
  };

  /** Until the command's group is empty the slot holds it, so the next stop tries again. */
  const endLeft = async (): Promise<void> => {
    if (ending || pid === undefined) return;
    ending = true;
    const gone = await endGroup(pid);
    ending = false;
    if (gone) settle(null, null);
    else slot.answer?.(false);
  };

  keeper.stdout?.setEncoding("utf8").on("data", noteReader(hear));
  // It can end while it is being told to: `close` says so.
  keeper.stdin?.on("error", () => {});
  keeper.on("error", (err: Error) => settle(null, neverStarted(err)));
  keeper.on("close", () => {
    // Nearly always a missing binary, which is worth saying plainly rather than leaving as a bare errno.
    if (over) return "error" in over ? settle(null, `Could not run ${command.bin}: ${over.error}`) : settle(over.ended, null);
    // Somebody ended the keeper itself. Without the command's number nothing leads to what it left.
    if (pid === undefined) return settle(null, null);
    keeperGone = true;
    void endLeft();
  });
  return status;
}

/**
 * End what runs in the workspace and everything it started. True once it is all
 * gone, at once when nothing runs, and false when something could not be ended:
 * the slot then still holds it, so it can be tried again. A second call while it
 * is being stopped joins the first. A start that waits meanwhile is called off
 * ({@link stopsAskedIn}). With `only`, a command of the other kind is left alone.
 */
export function stopRun(ctx: Where, only?: DetectedCommand["kind"]): Promise<boolean> {
  const slot = slots.get(ctx);
  slot.stopsAsked++;
  return only && slot.status.kind !== only ? Promise.resolve(true) : stopSlot(slot);
}

function stopSlot(slot: RunSlot): Promise<boolean> {
  const { end } = slot;
  if (!end) return Promise.resolve(true);
  return (slot.stopping ??= new Promise((resolve) => {
    const timer = setTimeout(() => slot.answer?.(false), STOP_WITHIN_MS);
    slot.answer = (gone) => {
      clearTimeout(timer);
      slot.stopping = null;
      slot.answer = null;
      resolve(gone);
    };
    slot.stopRequested = true;
    end();
  }));
}

/**
 * End what runs in a workspace the server no longer serves, and forget what ran.
 * The slot itself stays, for its count: a start that still waits is called off by it.
 */
export function dropRun(ctx: Where): void {
  const slot = slots.get(ctx);
  slot.stopsAsked++;
  // Kept until it is gone, so a server that shuts down meanwhile waits for it.
  void stopSlot(slot).then(() => {
    if (!slot.status.running) slot.status = { ...IDLE };
  });
}

/**
 * End every run this process started, across all workspaces.
 *
 * Called from the dashboard's shutdown sequence, so that the ports are free by
 * the time it says it is done.
 */
export async function shutdownRunCommands(): Promise<{ terminated: number }> {
  for (const slot of slots.values()) slot.stopsAsked++;
  const running = [...slots.values()].filter((slot) => slot.status.running);
  const gone = await Promise.all(running.map(stopSlot));
  return { terminated: gone.filter(Boolean).length };
}

/** Test seam: forget every workspace's job between cases. */
export function resetRunCommandJobs(): void {
  slots.clear();
}
