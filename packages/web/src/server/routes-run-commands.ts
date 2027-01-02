/**
 * Run and build the project from the dashboard.
 *
 * `GET /api/run-commands` lists what was detected plus the current job;
 * `POST /api/run-commands/start` runs one by id; `/status` polls it; `/stop`
 * interrupts it.
 *
 * ## Why this cannot run arbitrary commands
 *
 * The caller names an **id** from the detected list and nothing else. The
 * executable and *all* of its arguments come from `detectCommands()` on this
 * side, and the spawn uses no shell.
 *
 * There is deliberately no way to pass extra arguments. An earlier revision
 * allowed them on the reasoning that, without a shell, an argument is only
 * ever one literal argv entry — which is true and beside the point: flags are
 * the attack surface. `make --eval='$(shell ...)'` and
 * `cargo --config build.rustc-wrapper=...` both execute an arbitrary program
 * with no shell and no file on disk. A per-tool allowlist of safe flags would
 * be a guess that silently stops being true when a tool adds one, so the
 * control runs a detected command exactly as detected.
 *
 * The slot a command runs in, and how it is started and ended, are in
 * `run-slot.ts`, which the desktop app's "Start it" uses too.
 *
 * @module web/server/routes-run-commands
 */

import type { IncomingMessage, ServerResponse } from "node:http";

import type { ServerContext } from "./types.js";
import { refuseWhileRestricted } from "./trust-gate.js";
import { jsonResponse, errorResponse, readBody } from "./response-utils.js";
import { detectCommands, type DetectedCommand } from "./run-command-detect.js";
import { runStatusOf, startRun, stopRun } from "./run-slot.js";

function handleList(res: ServerResponse, ctx: ServerContext): boolean {
  jsonResponse(res, 200, {
    commands: detectCommands(ctx.projectDir),
    status: runStatusOf(ctx),
  });
  return true;
}

function handleStatus(res: ServerResponse, ctx: ServerContext): boolean {
  jsonResponse(res, 200, runStatusOf(ctx));
  return true;
}

function handleStop(res: ServerResponse, ctx: ServerContext): boolean {
  if (!runStatusOf(ctx).running) {
    jsonResponse(res, 409, { error: "No command is running" });
    return true;
  }
  // The control polls the status for the end, so this does not wait for it.
  void stopRun(ctx);
  jsonResponse(res, 200, { ok: true, message: "Stop requested." });
  return true;
}

async function handleStart(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  let id: string;
  try {
    const input = JSON.parse(await readBody(req, res)) as { id?: unknown };
    if (typeof input.id !== "string" || !input.id) {
      errorResponse(res, 400, "id is required");
      return true;
    }
    id = input.id;
  } catch {
    errorResponse(res, 400, "Invalid JSON body");
    return true;
  }

  // The id is resolved against this side's detection. A binary never arrives
  // from the caller, so there is nothing here to inject into.
  const command: DetectedCommand | undefined = detectCommands(ctx.projectDir)
    .find((c) => c.id === id);
  if (!command) {
    errorResponse(res, 404, `No detected command with id "${id}"`);
    return true;
  }

  // Asked again: the request took its time to arrive, and the folder's settings
  // can have changed meanwhile. From here to the start nothing is waited for.
  if (refuseWhileRestricted(res, ctx.projectDir)) return true;
  const status = startRun(ctx, command);
  if (!status) {
    jsonResponse(res, 409, {
      error: `"${runStatusOf(ctx).label}" is already running. Stop it first.`,
    });
    return true;
  }

  jsonResponse(res, 202, {
    ok: true,
    startedAt: status.startedAt,
    label: status.label,
    message: "Started. Poll /api/run-commands/status for progress.",
  });
  return true;
}

/** Handle /api/run-commands requests. Returns true if handled. */
export async function handleRunCommandsRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const path = new URL(req.url || "/", "http://localhost").pathname;
  const method = req.method || "GET";

  if (!path.startsWith("/api/run-commands")) return false;

  if (path === "/api/run-commands" && method === "GET") return handleList(res, ctx);
  if (path === "/api/run-commands/status" && method === "GET") return handleStatus(res, ctx);
  // A detected command is the repository's own script (package.json,
  // Makefile, manage.py), so it waits until the repository's execution config
  // has been accepted (see trust-gate.ts).
  if (path === "/api/run-commands/start" && method === "POST") {
    return refuseWhileRestricted(res, ctx.projectDir) ? true : handleStart(req, res, ctx);
  }
  if (path === "/api/run-commands/stop" && method === "POST") return handleStop(res, ctx);

  return false;
}
