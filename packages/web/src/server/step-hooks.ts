/**
 * What the desktop app does around a start of a step it asked for.
 *
 * A start can wait in the hub's queue for hours and then arrives like any
 * other `POST /api/hench/execute`, so what has to happen right before the
 * process starts, and what is to be said when it does not, can't be done where
 * the button was pressed. `routes-hench.ts` calls these around every start; the
 * app's side (`app/build-start.ts`) registers them and answers only for steps
 * it asked for.
 *
 * @module web/server/step-hooks
 */

import type { RunEnd } from "./routes-hench.js";
import type { ServerContext } from "./types.js";
import type { WebSocketBroadcaster } from "./websocket.js";

export interface StepHooks {
  /** After every check, right before the process: a refusal, or null to go on. Nothing is awaited between null and the start. */
  beforeStart(ctx: ServerContext, taskId: string): Promise<{ status: number; body: Record<string, unknown> } | null>;
  /** The process started. `ended` settles once it is gone. */
  started(
    ctx: ServerContext, taskId: string, broadcast: WebSocketBroadcaster | undefined, run: { pid?: number; ended: Promise<RunEnd> },
  ): void;
  /** The start was refused, by a check or by `beforeStart`. */
  refused(ctx: ServerContext, taskId: string, status: number, body: Record<string, unknown>): void;
}

let hooks: StepHooks | null = null;

export function setStepHooks(next: StepHooks | null): void {
  hooks = next;
}

export function stepHooks(): StepHooks | null {
  return hooks;
}
