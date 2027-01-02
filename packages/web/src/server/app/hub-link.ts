/**
 * How a start reaches the machine's queue. The hub limits how much runs at
 * once, waits for memory and pauses for an update, and it does all of that only
 * for requests that come through it. So a build asked for through the hub is
 * sent back to it, instead of being started here behind its back.
 *
 * Where the hub is comes from the user's own n-dx folder, never from the
 * request: anybody could name another address there.
 *
 * @module web/server/app/hub-link
 */

import { request, type IncomingMessage } from "node:http";
import { isRecord } from "../../shared/index.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import { errorMessage } from "../response-utils.js";
import { resolveHubAccess } from "../sidecar/hub-snapshot-fetch.js";

/** Whose folder a build is for, as the hub knows it. */
export interface Through {
  /** `/p/<id>`; null when the request did not come through a hub. */
  prefix: string | null;
  /** The worktree's key; null for the project's own folder. */
  workspace: string | null;
  broadcast?: WebSocketBroadcaster;
}

const PREFIX = /^\/p\/[A-Za-z0-9._~%-]+$/;
/** A start makes a copy of the unsaved files first, which can take minutes. */
const START_MS = 30 * 60_000;
const ASK_MS = 10_000;

/** The prefix the hub adds to what it passes on, or null. */
export function prefixOf(req: Pick<IncomingMessage, "headers">): string | null {
  const sent = req.headers["x-forwarded-prefix"];
  const prefix = Array.isArray(sent) ? sent[0] : sent;
  return prefix && PREFIX.test(prefix) ? prefix : null;
}

export interface HubAnswer {
  status: number;
  body: Record<string, unknown>;
}

/** Null when the hub is not there or did not answer. */
async function ask({ prefix, workspace }: Through, method: string, path: string, body: unknown, limit: number): Promise<HubAnswer | null> {
  const hub = resolveHubAccess();
  if (!hub || !prefix) return null;
  const slot = workspace === null ? "" : `/w/${encodeURIComponent(workspace)}`;
  try {
    const headers = { "Content-Type": "application/json", ...(hub.token ? { "X-Ndx-Token": hub.token } : {}) };
    const text = body === undefined ? undefined : JSON.stringify(body);
    return await send(`${hub.baseUrl}${prefix}${slot}${path}`, { method, headers, limit }, text);
  } catch (err) {
    console.warn(`[app-build] the hub did not answer ${method} ${path}: ${errorMessage(err)}`);
    return null;
  }
}

/** Not `fetch`: that gives up after five minutes without an answer, whatever the limit. */
function send(
  url: string, { method, headers, limit }: { method: string; headers: Record<string, string>; limit: number }, body: string | undefined,
): Promise<HubAnswer> {
  return new Promise((resolve, reject) => {
    const length = body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) };
    const req = request(url, { method, headers: { ...headers, ...length }, agent: false, signal: AbortSignal.timeout(limit) }, (res) => {
      let text = "";
      res.setEncoding("utf-8");
      res.on("data", (chunk: string) => { text += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: readObject(text) }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

function readObject(text: string): Record<string, unknown> {
  try {
    const answer: unknown = JSON.parse(text);
    return isRecord(answer) ? answer : {};
  } catch {
    // Not an answer of the hub's own: its status says enough.
    return {};
  }
}

export const startThroughHub = (through: Through, request: { taskId: string; options: unknown }): Promise<HubAnswer | null> =>
  ask(through, "POST", "/api/hench/execute", request, START_MS);

/** False when it does not wait there: it may be starting, or gone. Null when the hub did not say. */
export async function takeOutOfQueue(through: Through, taskId: string): Promise<boolean | null> {
  const answer = await ask(through, "DELETE", `/api/hub/queue/${encodeURIComponent(taskId)}`, undefined, ASK_MS);
  if (!answer || (answer.status !== 200 && answer.status !== 404)) return null;
  return answer.status === 200;
}

/** The tasks that wait for their turn in this folder, whoever asked for them. Null when the hub did not say. */
export async function waitingHere(through: Through): Promise<string[] | null> {
  const answer = await ask(through, "GET", "/api/hub/queue", undefined, ASK_MS);
  if (answer?.status !== 200 || !Array.isArray(answer.body.entries)) return null;
  return answer.body.entries.filter(isRecord)
    .filter((e) => (e.workspace ?? null) === through.workspace && `/p/${encodeURIComponent(String(e.projectId))}` === through.prefix)
    .flatMap((e) => (typeof e.taskId === "string" ? [e.taskId] : []));
}
