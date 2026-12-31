/**
 * `/api/hub/*` — the hub's own API, distinct from any project server's.
 *
 *   GET    /api/hub/health          — hub liveness: pid, port, uptime, project count,
 *                                     the build it runs (version, build-stamp hash, package root),
 *                                     and `faults`: what it cannot do ("no-ndx-bin", "no-ndx-cli");
 *                                     with the per-user token, also the `execPath` it runs under
 *   GET    /api/hub/projects        — registered projects with live child status
 *   POST   /api/hub/handover        — token only: write the live browser sessions, the queue and
 *                                     paused epic-by-epic runs for the hub that replaces this one
 *                                     (session-handover.ts); { forUpdate: true, holder } first
 *                                     makes the update's last quiet check and seals the hub
 *   POST   /api/hub/hold            — token only: take or renew the hold on new runs
 *                                     { holder, reason?, ttlMs? } (admission.ts)
 *   DELETE /api/hub/hold            — token only: release it { holder }; the queue drains at once
 *   GET    /api/hub/live-work       — token only: whether stopping the hub would end
 *                                     anything, across every project (live-work.ts)
 *   GET    /api/hub/queue           — admission limits, what is running, what is waiting
 *   DELETE /api/hub/queue/:taskId   — only under /p/<id>/, with the worktree's slot or header when
 *                                     it was asked for in one: take that waiting run out; 404 when
 *                                     this project has none. One that starts or runs is not touched
 *   GET    /api/hub/overview        — every project with its child's live status, for the home page
 *                                     (with ?hubSession=1, whether the hub session can run)
 *   GET    /api/hub/new-project     — where a new project would go: the suggested
 *                                     parent, and (with ?parent=&name=) the exact
 *                                     absolute path those would create
 *   POST   /api/hub/projects        — register { id, repoRoot, worktree?, name? } and start its server (always from the hub's own binary)
 *   POST   /api/hub/projects/new    — create { parent, name } as a folder, register it,
 *                                     and answer with the URL of its setup page
 *   DELETE /api/hub/projects/:id    — stop the server and forget the project
 *   DELETE /api/hub/projects/:id/worktrees/:path
 *                                   — unregister one worktree; the last one
 *                                     takes the project (and, with keepAlive
 *                                     off, the hub) with it
 *                                     Both answer 409, removing nothing, when
 *                                     the server could not be stopped.
 *   GET    /api/hub/extensions[?project=<id>]
 *                                   — installed extensions: manifest, state,
 *                                     compatibility, sidecar; with a project,
 *                                     its resolved dashboard links
 *   POST   /api/hub/extensions/:name/stop
 *                                   — stop that extension's sidecar
 *   POST   /api/hub/extensions/:name/frame?project=<id>
 *                                   — a frame key for its Sidecar drawer tab,
 *                                     answered as the finished keyed URL
 *   POST   /api/hub/mounts/:name    — where a browser opens that sidecar:
 *                                     `/x/<name>/~<key>/` with the token on
 *                                     (the sign-in page asks for it)
 *
 * **Versioned.** `GET`/`POST /projects` and the `/extensions` routes are the
 * extension API (docs/architecture/extensions.md, "Versioned hub API"): each
 * answer carries `apiVersion`, and a breaking change to any of them bumps it.
 * Their contract tests are packages/web/tests/integration/hub-extension-api.test.ts.
 *
 * Every one of those is also answered under a project prefix —
 * `/p/<id>/api/hub/queue` — and under a worktree slot — `/w/<key>/…`,
 * `/p/<id>/w/<key>/…` — because those are the only addresses a viewer can
 * reach. The dashboard is served by the project's own server through the
 * proxy, so its base path is `/p/<id>/` plus `/w/<key>` on a worktree page,
 * and every root-relative fetch it makes is rewritten to sit under the whole
 * of it (`installBasePathFetch`). Without this the hub's own API is
 * unreachable from the page the hub is serving, and the request would be
 * proxied to a child that has never heard of it.
 *
 * The two are not treated alike. The prefix narrows the answer — addressed
 * that way, `/queue` is about that project rather than the whole machine —
 * while the slot is dropped, because no answer here is per worktree.
 *
 * Deliberately framework-free and self-contained: the hub must not import
 * from `src/server/`, so the two JSON helpers are local rather than shared
 * with response-utils.ts.
 *
 * @module web/hub/routes
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { detectBasePath, projectIdFromBasePath, requestAccess, safeDecodeSegment, stripBasePath, stripWorkspaceSlot } from "../shared/index.js";
import type { HubHost } from "./hub-host.js";
import type { AdmissionHold } from "./admission.js";
import type { RegisterProjectInput } from "./project-view.js";
import { buildHubOverview, fetchChildSnapshot } from "./overview.js";
import { renderCards } from "./home.js";
import { deriveProjectId, isDirectory, isReservedProjectId, planNewProject, suggestedParentDir, writeHubMarkerFiles } from "./new-project.js";
import type { NewProjectPlan } from "./new-project.js";
import { EXTENSION_API_VERSION, buildExtensionsAnswer, resolveFrameUrl } from "./extensions.js";
import { SidecarManager } from "./sidecars.js";
import { hubBuildIdentity, isPackageNamed } from "./build-identity.js";
import { DEFAULT_IDLE_STOP_MINUTES } from "./frame-keys.js";
import { probeHubLens } from "./session-host.js";

const HUB_PREFIX = "/api/hub";
const MAX_BODY_BYTES = 64 * 1024;
/** Ids appear in paths (`/p/:id/`) and file names; keep them to a safe alphabet. */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * Run `fn` once the response is off to the client.
 *
 * The hub closes itself when its last project unregisters, and that close
 * destroys open sockets — including the one still carrying the answer that
 * said so. Waiting for `finish` means the caller reads its response and only
 * then finds the port gone.
 */
function afterResponse(res: ServerResponse, fn: () => void): void {
  if (res.writableFinished) setImmediate(fn);
  else res.once("finish", fn);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function error(res: ServerResponse, status: number, message: string): void {
  json(res, status, { error: message });
}

function noSuchProject(res: ServerResponse, id: string): void {
  error(res, 404, `No project registered as "${id}"`);
}

/**
 * 409 for a removal refused because the project's server could not be
 * stopped. The hub could not identify the pid, so by now it may name an
 * unrelated program: the reader is told to check it before ending it.
 */
function serverStillRunning(res: ServerResponse, id: string, pid: number, body: Record<string, unknown>): void {
  json(res, 409, {
    error:
      `The server for project "${id}" (pid ${pid}) is still running and could not be stopped, ` +
      `so the project stays registered. Check that pid ${pid} is this project's n-dx server; ` +
      `if it is, end it and try again.`,
    pid,
    ...body,
  });
}

function noSuchExtension(res: ServerResponse, name: string): void {
  error(res, 404, `No extension is named "${name}"`);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf-8");
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("request body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** The request's JSON body, or undefined once a 400 naming what was wrong with it has been sent. */
async function readJsonBodyOr400(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  try {
    return await readJsonBody(req);
  } catch (err) {
    error(res, 400, (err as Error).message);
    return undefined;
  }
}

/**
 * Whether `ndxBin` is something the hub should spawn.
 *
 * Registration already needs the dashboard's Origin and the per-user token,
 * so only this user's own processes reach it; this is the belt to those
 * braces. The hub exists to run `web serve`, so it accepts the one script
 * that is — `@n-dx/web`'s `dist/cli/index.js`, from a checkout or an
 * install — or an `ndx` / `n-dx` launcher, and refuses any other executable.
 */
export function isAcceptableNdxBin(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  // `…/dist/cli/index.js` is a *shape*, and any directory can be given it.
  // Ask the package that owns the file who it is instead: an impostor dropped
  // at /tmp/x/web/dist/cli/index.js passed the shape test and was spawned.
  // Identity, not location: the hub spawns whatever it accepts here, so
  // matching on where a file sits means anyone who can create a directory can
  // offer it a process to run.
  if (/\/dist\/cli\/index\.(m|c)?js$/.test(normalized)) {
    return isPackageNamed(dirname(dirname(dirname(path))), "@n-dx/web");
  }
  const base = normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase();
  // A launcher is a shim with nothing to interrogate, so its name is all
  // there is to go on. It stays the weaker of the two checks, which is why
  // the Origin and token gates in front of registration are the real control.
  return /^(ndx|n-dx)(\.(cmd|exe|ps1))?$/.test(base);
}

/**
 * Validate a registration body. The project server is always spawned from
 * `selfBin` — the hub's own entry point — whatever the body says.
 */
export function parseRegisterInput(body: unknown, selfBin: string): { input: RegisterProjectInput } | { problem: string } {
  if (!body || typeof body !== "object") return { problem: "body must be a JSON object" };
  const b = body as Record<string, unknown>;

  if (typeof b.id !== "string" || !ID_PATTERN.test(b.id)) {
    return { problem: "id must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" };
  }
  if (isReservedProjectId(b.id)) {
    return { problem: `id "${b.id}" is reserved: /x/ is where the hub mounts extension sidecars` };
  }
  if (typeof b.repoRoot !== "string" || !isAbsolute(b.repoRoot)) {
    return { problem: "repoRoot must be an absolute path" };
  }
  if (!isDirectory(b.repoRoot)) return { problem: `repoRoot is not a directory: ${b.repoRoot}` };
  // The binary is the hub's own, never the caller's: a body's `ndxBin` (sent
  // by older `ndx start` versions) is ignored, so nothing a request carries
  // chooses what the hub executes.
  if (!selfBin || !isAcceptableNdxBin(selfBin)) {
    return { problem: "The hub cannot tell which n-dx binary to run, so it registered nothing; the next `ndx start` replaces a hub in this state." };
  }
  if (b.worktree !== undefined) {
    if (typeof b.worktree !== "string" || !isAbsolute(b.worktree)) {
      return { problem: "worktree must be an absolute path" };
    }
    if (!isDirectory(b.worktree)) return { problem: `worktree is not a directory: ${b.worktree}` };
  }
  if (b.name !== undefined && (typeof b.name !== "string" || !b.name.trim())) {
    return { problem: "name must be a non-empty string" };
  }

  return {
    input: {
      id: b.id,
      repoRoot: b.repoRoot,
      worktree: typeof b.worktree === "string" ? b.worktree : undefined,
      name: typeof b.name === "string" ? b.name.trim() : undefined,
    },
  };
}

/**
 * Serialize a plan for the form: the path it would create, whether it can, and
 * the suggested parent so the field can be prefilled on first load.
 */
function newProjectAnswer(plan: NewProjectPlan, defaultParent: string): Record<string, unknown> {
  return {
    defaultParent,
    parent: plan.parent,
    name: plan.name,
    path: plan.path,
    ok: plan.ok,
    problem: plan.problem,
    note: plan.note,
    exists: plan.exists,
  };
}

/**
 * GET /api/hub/new-project[?parent=&name=] — the preview behind the form's
 * "will create" line.
 *
 * Answers 200 whatever it finds, including for a path it refuses: the form
 * shows `problem` as the operator types, and a 4xx for a half-typed name would
 * be noise in the console on every keystroke. Creation is the POST below, and
 * it re-plans rather than trusting this answer.
 */
function handleNewProjectPreview(res: ServerResponse, hub: HubHost, query: URLSearchParams): boolean {
  const defaultParent = suggestedParentDir(hub.listProjects());
  const parent = query.get("parent") ?? "";
  const name = query.get("name") ?? "";
  const plan = planNewProject({ parent: parent || defaultParent, name });
  json(res, 200, newProjectAnswer(plan, defaultParent));
  return true;
}

/**
 * POST /api/hub/projects/new — create the folder and register it.
 *
 * The folder is all this makes: `ndx init` is not run here. The answer carries
 * the new project's URL, the browser goes there, and the project server's own
 * setup wizard does the initializing — one path into init, the one that
 * already asks about assistants, the LLM vendor and git.
 */
async function handleNewProject(req: IncomingMessage, res: ServerResponse, hub: HubHost): Promise<boolean> {
  const body = await readJsonBodyOr400(req, res);
  if (body === undefined) return true;
  const b = (body ?? {}) as Record<string, unknown>;
  const defaultParent = suggestedParentDir(hub.listProjects());
  const parent = typeof b.parent === "string" && b.parent.trim() ? b.parent : defaultParent;
  const name = typeof b.name === "string" ? b.name : "";

  // Re-planned here rather than taken from the preview: the filesystem may
  // have changed since, and a client is not a source of truth about what it
  // is allowed to create.
  const plan = planNewProject({ parent, name });
  if (!plan.ok) {
    json(res, 400, { error: plan.problem, ...newProjectAnswer(plan, defaultParent) });
    return true;
  }

  const registered = hub.listProjects().find((p) => p.repoRoot === plan.path || p.worktrees.includes(plan.path));
  if (registered) {
    json(res, 409, {
      error: `That folder is already registered as "${registered.id}".`,
      project: registered,
      url: `/p/${encodeURIComponent(registered.id)}/`,
      ...newProjectAnswer(plan, defaultParent),
    });
    return true;
  }

  if (!hub.repairSelfBin()) {
    error(res, 500, "The hub cannot tell which n-dx binary to run — register this folder with `ndx start` instead.");
    return true;
  }

  // The same rule `parseRegisterInput` applies before every registration.
  // Nothing a client sends reaches `selfBin` — it is resolved from this
  // process's own entry point — so this is an assertion, not a filter, and
  // it is here because this is the other place the hub decides what to spawn.
  // Leaving the invariant to one of the two routes is how the next edit to
  // `resolveSelfBin` quietly becomes an arbitrary-exec bug.
  if (!isAcceptableNdxBin(hub.selfBin)) {
    error(res, 500, `The hub will not spawn ${hub.selfBin} — register this folder with \`ndx start\` instead.`);
    return true;
  }

  // After both refusals above: a rejected request must not leave an empty
  // directory behind for the operator to clean up.
  try {
    mkdirSync(plan.path, { recursive: true });
  } catch (err) {
    error(res, 500, `Could not create ${plan.path}: ${(err as Error).message}`);
    return true;
  }

  const taken = new Map(hub.listProjects().map((p) => [p.id, p.repoRoot]));
  const id = deriveProjectId(plan.path, taken);
  const { project } = await hub.registerProject({
    id,
    repoRoot: plan.path,
    worktree: plan.path,
    name: plan.name,
  });

  // The markers `ndx start` would have left. Written after the child has its
  // port, so the folder is indistinguishable from one registered by the CLI —
  // which is what makes `ndx start stop` work in it.
  if (hub.listeningPort) {
    writeHubMarkerFiles(plan.path, { hubPid: process.pid, hubPort: hub.listeningPort, projectId: id });
  }

  json(res, 201, {
    project,
    path: plan.path,
    // Where the setup wizard is: the project server serves it at the project
    // root while the folder is uninitialized.
    url: `/p/${encodeURIComponent(id)}/`,
  });
  return true;
}

/**
 * GET /api/hub/extensions[?project=<id>] — n-dx's extension list joined with
 * the running sidecars. A project id (the query, else the `/p/<id>/` prefix)
 * adds each extension's links resolved for that project; an unknown one is 404.
 */
async function handleExtensions(res: ServerResponse, hub: HubHost, projectId: string | null): Promise<boolean> {
  const project = projectId !== null ? hub.getProject(projectId) : null;
  if (projectId !== null && !project) {
    noSuchProject(res, projectId);
    return true;
  }
  const listed = await hub.listExtensions();
  if (!listed.ok) {
    error(res, 503, listed.error);
    return true;
  }
  json(res, 200, buildExtensionsAnswer(listed, hub.sidecars.list(), project ?? undefined));
  return true;
}

/**
 * POST /api/hub/extensions/:name/frame?project=<id> — issue a frame key for
 * that extension's Sidecar drawer tab and answer the finished URL, so no
 * client builds one. 404 unless the project is registered and the extension
 * is enabled (approved and compatible) with a sidecar and a `sidecarTab`.
 */
async function handleFrameKey(res: ServerResponse, hub: HubHost, name: string, projectId: string | null): Promise<boolean> {
  if (projectId === null) {
    error(res, 400, "project is required: ?project=<id>, or address /p/<id>/api/hub/…");
    return true;
  }
  const project = hub.getProject(projectId);
  if (!project) {
    noSuchProject(res, projectId);
    return true;
  }
  if (!SidecarManager.isName(name)) {
    noSuchExtension(res, name);
    return true;
  }
  const listed = await hub.listExtensions();
  if (!listed.ok) {
    error(res, 503, listed.error);
    return true;
  }
  const ext = listed.extensions.find((e) => e.name === name);
  if (!ext) {
    hub.frameKeys.revoke(name);
    noSuchExtension(res, name);
    return true;
  }
  if (ext.state !== "enabled") {
    hub.frameKeys.revoke(name);
    json(res, 404, { error: `The ${name} extension is ${ext.state}: ${ext.reason}`, state: ext.state });
    return true;
  }
  const tab = ext.manifest?.sidecar ? ext.manifest.sidecarTab : undefined;
  if (!tab) {
    error(res, 404, `The ${name} extension declares no Sidecar drawer tab`);
    return true;
  }
  const idleMinutes = ext.manifest?.sidecar?.idleStopMinutes ?? DEFAULT_IDLE_STOP_MINUTES;
  const issued = hub.frameKeys.issue(name, project.id, idleMinutes * 60_000);
  json(res, 200, {
    apiVersion: EXTENSION_API_VERSION,
    url: resolveFrameUrl(name, issued.key, tab.path, project),
    expiresAt: new Date(issued.expiresAt).toISOString(),
  });
  return true;
}

const MAX_HOLDER_LENGTH = 200;
const MAX_HOLD_REASON_LENGTH = 500;

/**
 * `POST /api/hub/hold { holder, reason?, ttlMs? }` takes or renews the hold;
 * `DELETE /api/hub/hold { holder }` releases it. Another holder's hold is a
 * 409 naming it. `ttlMs` is clamped (admission.ts, `boundHoldTtl`).
 */
async function handleHold(req: IncomingMessage, res: ServerResponse, hub: HubHost, method: string): Promise<boolean> {
  const body = await readJsonBodyOr400(req, res);
  if (body === undefined) return true;
  const { holder, reason, ttlMs } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  if (typeof holder !== "string" || !holder.trim() || holder.length > MAX_HOLDER_LENGTH) {
    error(res, 400, `holder must be a non-empty string of at most ${MAX_HOLDER_LENGTH} characters`);
    return true;
  }
  if (method === "DELETE") {
    const outcome = hub.admission.releaseHold(holder);
    if (!outcome.ok) return heldByAnother(res, outcome.heldBy);
    json(res, 200, { released: outcome.released });
    return true;
  }
  if (reason !== undefined && (typeof reason !== "string" || reason.length > MAX_HOLD_REASON_LENGTH)) {
    error(res, 400, `reason must be a string of at most ${MAX_HOLD_REASON_LENGTH} characters`);
    return true;
  }
  if (ttlMs !== undefined && (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0)) {
    error(res, 400, "ttlMs must be a positive number of milliseconds");
    return true;
  }
  const outcome = hub.admission.takeHold(holder, reason ?? "", ttlMs);
  if (!outcome.ok) return heldByAnother(res, outcome.heldBy);
  json(res, 200, { hold: outcome.hold, renewed: outcome.renewed });
  return true;
}

function heldByAnother(res: ServerResponse, heldBy: AdmissionHold): true {
  json(res, 409, { error: `New runs are already held by ${heldBy.holder}`, hold: heldBy });
  return true;
}

/** Handle a `/api/hub/*` request. Returns false when the path is not the hub's. */
export async function handleHubRoute(req: IncomingMessage, res: ServerResponse, hub: HubHost): Promise<boolean> {
  const [rawUrl, rawQuery = ""] = (req.url || "/").split("?");

  // A viewer's fetch arrives under its own base path; the hub's API is the
  // same API either way, and the prefix says which project is asking.
  const prefix = detectBasePath(rawUrl);
  const afterPrefix = prefix ? stripBasePath(prefix, rawUrl) : rawUrl;
  const scopedProjectId = prefix ? projectIdFromBasePath(prefix) : null;

  // That base path also carries `/w/<key>` on a worktree page, and
  // `installBasePathFetch` puts the whole of it on every root-relative fetch
  // the viewer makes — so the run-queue strip asks for
  // `/p/<id>/w/<key>/api/hub/queue`. The slot names the worktree the viewer is
  // looking at, which is the project server's concern and never this API's:
  // every answer here is about the hub, or about the project the prefix named.
  // Dropping it is therefore the whole adjustment. Left on, the path matches
  // nothing here, falls through to the proxy, and 404s at a project server
  // that has never heard of `/api/hub` — which the strip renders as "no hub",
  // silently showing nothing on every worktree page. The one route that is
  // about a worktree's own work, `DELETE /queue/:taskId`, reads its key below.
  const slot = stripWorkspaceSlot(afterPrefix);
  const { url } = slot;

  if (url !== HUB_PREFIX && !url.startsWith(`${HUB_PREFIX}/`)) return false;
  const path = url.slice(HUB_PREFIX.length);
  const method = req.method || "GET";
  const query = new URLSearchParams(rawQuery);

  // An unknown id under the prefix is the proxy's 404 to give, not a silent
  // answer about some other project.
  if (scopedProjectId !== null && !hub.getProject(scopedProjectId)) {
    noSuchProject(res, scopedProjectId);
    return true;
  }

  if (path === "/health" && method === "GET") {
    json(res, 200, {
      ok: true,
      pid: process.pid,
      port: hub.listeningPort,
      startedAt: hub.startedAt,
      registryPath: hub.registryPath,
      projects: hub.listProjects().length,
      // `ndx start` compares this with the build it would spawn, so a hub
      // left running from an older dist/ is named rather than misread.
      build: hubBuildIdentity(),
      // What this hub cannot do — no n-dx binary for project servers, no
      // n-dx CLI for extensions. `ndx start` replaces a hub that reports any.
      faults: hub.faults(),
      // The executable this hub runs under, for the per-user token only: the
      // desktop app stops for an update only a hub running from its own bundle.
      ...(requestAccess(req.headers, hub.token, hub.credentials) === "token" && { execPath: process.execPath }),
    });
    return true;
  }

  // `ndx start` replacing this hub, or `ndx hub stop --for-update`, just
  // before it stops it: write the sessions and queue for the new hub. The
  // per-user token only — a browser session can never ask a hub to write its
  // sessions anywhere. `{ forUpdate: true, holder }` is the update's last
  // quiet check, made here (Hub.handOver).
  if (path === "/handover" && method === "POST" && scopedProjectId === null) {
    if (requestAccess(req.headers, hub.token, hub.credentials) !== "token" || !hub.token) {
      error(res, 403, "Only the per-user token can ask the hub to hand its sessions over");
      return true;
    }
    const body = await readJsonBodyOr400(req, res);
    if (body === undefined) return true;
    const { forUpdate, holder } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    if (forUpdate !== undefined && typeof forUpdate !== "boolean") {
      error(res, 400, "forUpdate must be true or false");
      return true;
    }
    if (forUpdate && (typeof holder !== "string" || !holder.trim() || holder.length > MAX_HOLDER_LENGTH)) {
      error(res, 400, `holder must be a non-empty string of at most ${MAX_HOLDER_LENGTH} characters`);
      return true;
    }
    const outcome = await hub.handOver(forUpdate ? { forUpdate: true, holder: holder as string } : {});
    if (!outcome.ok) {
      json(res, outcome.status, { error: outcome.error, ...(outcome.liveWork ? { liveWork: outcome.liveWork } : {}) });
      return true;
    }
    const { ok: _ok, ...written } = outcome;
    json(res, 200, written);
    return true;
  }

  // The desktop app's quiet-moment update: hold new runs, then wait for quiet.
  // The per-user token only, like the hand-over: a browser session must not
  // be able to pause the machine or learn what runs across every project.
  if ((path === "/hold" || path === "/live-work") && scopedProjectId === null) {
    if (requestAccess(req.headers, hub.token, hub.credentials) !== "token" || !hub.token) {
      error(res, 403, "Only the per-user token can hold new runs or read live work");
      return true;
    }
    if (path === "/live-work" && method === "GET") {
      json(res, 200, await hub.liveWork());
      return true;
    }
    if (path === "/hold" && (method === "POST" || method === "DELETE")) {
      return handleHold(req, res, hub, method);
    }
  }

  if (path === "/projects" && method === "GET") {
    json(res, 200, { apiVersion: EXTENSION_API_VERSION, projects: hub.listProjects() });
    return true;
  }

  if (path === "/extensions" && method === "GET") {
    return handleExtensions(res, hub, query.get("project") ?? scopedProjectId);
  }

  const stopMatch = path.match(/^\/extensions\/([^/]+)\/stop$/);
  if (stopMatch && method === "POST") {
    const name = safeDecodeSegment(stopMatch[1]);
    if (!SidecarManager.isName(name)) {
      noSuchExtension(res, name);
      return true;
    }
    // Stopping one that is not running is not an error: the caller wants it
    // stopped, and it is. The next request to `/x/<name>/` starts it again.
    // Core asks for this on disable, remove and a changed approval, so the
    // extension's frame keys are dropped with it; a tab asks for a new one.
    hub.frameKeys.revoke(name);
    json(res, 200, { apiVersion: EXTENSION_API_VERSION, name, stopped: await hub.sidecars.stop(name) });
    return true;
  }

  const frameMatch = path.match(/^\/extensions\/([^/]+)\/frame$/);
  if (frameMatch && method === "POST") {
    return handleFrameKey(res, hub, safeDecodeSegment(frameMatch[1]), query.get("project") ?? scopedProjectId);
  }

  // The sign-in page at `/x/<name>/` asks for the keyed mount here, with the
  // session it holds. Not part of the versioned extension API: it is the
  // browser's route into a sidecar, and a script with the token needs none.
  const mountMatch = path.match(/^\/mounts\/([^/]+)$/);
  if (mountMatch && method === "POST") {
    const name = safeDecodeSegment(mountMatch[1]);
    if (!SidecarManager.isName(name)) {
      noSuchExtension(res, name);
      return true;
    }
    json(res, 200, { name, path: hub.sidecars.mountBase(name) });
    return true;
  }

  // Feeds the home page, and its refresh tick: `html` is the same markup the
  // page was served with, rendered once here rather than a second time in the
  // browser, so there is one renderer and not two that can disagree.
  // `?hubSession=1` (the deferred home's first read) also asks the hub
  // session's host whether it can run the hub lens, as the served page does.
  if (path === "/overview" && method === "GET") {
    const projects = hub.listProjects();
    const withSession = query.get("hubSession") === "1";
    const [overview, hubSession] = await Promise.all([
      buildHubOverview(projects, (port) => fetchChildSnapshot(port, 2_000, hub.token)),
      withSession ? probeHubLens(hub.sessionHosts, projects, { token: hub.token }) : undefined,
    ]);
    json(res, 200, { ...overview, html: renderCards(overview), ...(hubSession !== undefined && { hubSession }) });
    return true;
  }

  // The Overview strip reads this for queue length and the low-memory pause.
  // A GET so it re-measures: the gate's own numbers are only as fresh as its
  // last decision, which may be minutes old on an idle machine.
  if (path === "/queue" && method === "GET") {
    await hub.admission.measure();
    json(res, 200, hub.queueSnapshot(scopedProjectId ?? undefined));
    return true;
  }

  // Only a project's own waiting runs, in the worktree the address names (the
  // slot or the header, as the execute request's own): from the root, or for
  // another project's entry, there is nothing to find.
  const waitingMatch = path.match(/^\/queue\/([^/]+)$/);
  if (waitingMatch && method === "DELETE") {
    const taskId = safeDecodeSegment(waitingMatch[1]);
    const header = req.headers["x-ndx-workspace"];
    const workspace = (Array.isArray(header) ? header[0] : header) || slot.key || null;
    if (scopedProjectId === null || !hub.admission.takeOut({ projectId: scopedProjectId, workspace, taskId })) {
      error(res, 404, "Nothing of this project waits in the queue under that id");
      return true;
    }
    json(res, 200, { taskId, workspace, removed: true });
    return true;
  }

  if (path === "/new-project" && method === "GET") {
    return handleNewProjectPreview(res, hub, query);
  }

  if (path === "/projects/new" && method === "POST") {
    return handleNewProject(req, res, hub);
  }

  if (path === "/projects" && method === "POST") {
    const body = await readJsonBodyOr400(req, res);
    if (body === undefined) return true;
    hub.repairSelfBin();
    const parsed = parseRegisterInput(body, hub.selfBin);
    if ("problem" in parsed) {
      error(res, 400, parsed.problem);
      return true;
    }
    const { created, project } = await hub.registerProject(parsed.input);
    json(res, created ? 201 : 200, { apiVersion: EXTENSION_API_VERSION, project });
    return true;
  }

  const projectMatch = path.match(/^\/projects\/([^/]+)$/);
  if (projectMatch) {
    const id = safeDecodeSegment(projectMatch[1]);
    if (method === "GET") {
      const project = hub.getProject(id);
      if (!project) {
        noSuchProject(res, id);
        return true;
      }
      json(res, 200, { project });
      return true;
    }
    if (method === "DELETE") {
      const removal = await hub.removeProject(id);
      if (removal.outcome === "unknown") {
        noSuchProject(res, id);
        return true;
      }
      if (removal.outcome === "still-running") {
        serverStillRunning(res, id, removal.pid, { project: removal.project });
        return true;
      }
      json(res, 200, { removed: id, hubExiting: hub.projectCount === 0 && !hub.keepAlive });
      afterResponse(res, () => hub.exitIfEmpty());
      return true;
    }
  }

  // DELETE /projects/:id/worktrees/:encodedPath — `ndx start stop` in one
  // worktree. The project stays up while other worktrees are registered.
  const worktreeMatch = path.match(/^\/projects\/([^/]+)\/worktrees\/([^/]+)$/);
  if (worktreeMatch && method === "DELETE") {
    const id = safeDecodeSegment(worktreeMatch[1]);
    const worktree = safeDecodeSegment(worktreeMatch[2]);
    const result = await hub.removeWorktree(id, worktree);
    if (!result.projectKnown) {
      noSuchProject(res, id);
      return true;
    }
    if (result.stillRunningPid !== null) {
      serverStillRunning(res, id, result.stillRunningPid, {
        project: result.project, projectId: id, worktree, worktreeKnown: result.worktreeKnown,
        projectRemoved: false, remaining: result.remaining, hubExiting: false,
      });
      return true;
    }
    json(res, 200, {
      project: result.project,
      projectId: id,
      worktree,
      worktreeKnown: result.worktreeKnown,
      projectRemoved: result.projectRemoved,
      remaining: result.remaining,
      hubExiting: result.hubExiting,
    });
    if (result.hubExiting) afterResponse(res, () => hub.exitIfEmpty());
    return true;
  }

  error(res, 405, `${method} ${url} is not supported`);
  return true;
}
