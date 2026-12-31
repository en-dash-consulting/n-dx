/**
 * JSON requests to the hub on 127.0.0.1, carrying the per-user token as
 * `X-Ndx-Token` when there is one.
 *
 * The token lives in a private field and goes nowhere but that header: not
 * into errors, logs, results or anything a renderer can reach. Only read-only
 * GETs, `POST /api/auth/nonce`, `POST /api/hub/projects` and, for an update at
 * a quiet moment, `POST`/`DELETE /api/hub/hold` are issued — never a stop,
 * delete or handover route. Stopping the app's own hub for an update is
 * `ndx hub stop --for-update` (hub-launch.ts), which refuses unless held and quiet.
 */

import { request as httpRequest } from "node:http";

import { appView, dashboardPath, hubOrigin, type Selection } from "../shared/addresses.js";

export interface HubResponse {
  /** HTTP status; 0 when the hub could not be reached or timed out. */
  status: number;
  body: unknown;
  /** The answer's `ETag`, when it has one. */
  etag?: string;
}

export const DEFAULT_TIMEOUT_MS = 3_000;

export class HubClient {
  readonly port: number;
  readonly #token: string | null;

  constructor(port: number, token: string | null) {
    this.port = port;
    this.#token = token;
  }

  get origin(): string {
    return hubOrigin(this.port);
  }

  request(method: "GET" | "POST" | "DELETE", path: string, body?: unknown, timeoutMs = DEFAULT_TIMEOUT_MS, ifNoneMatch: string | null = null): Promise<HubResponse> {
    return new Promise((resolve) => {
      const payload = body === undefined ? null : JSON.stringify(body);
      const headers: Record<string, string | number> = { Accept: "application/json" };
      if (payload !== null) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = Buffer.byteLength(payload);
      }
      if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;
      if (this.#token) headers["X-Ndx-Token"] = this.#token;
      const req = httpRequest({ host: "127.0.0.1", port: this.port, method, path, headers }, (res) => {
        let text = "";
        res.setEncoding("utf-8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => {
          let parsed: unknown = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode ?? 0, body: parsed, ...(res.headers.etag && { etag: res.headers.etag }) });
        });
        res.on("error", () => resolve({ status: 0, body: null }));
      });
      req.setTimeout(timeoutMs, () => req.destroy(new Error("timeout")));
      req.on("error", () => resolve({ status: 0, body: null }));
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  health(): Promise<HubResponse> {
    return this.request("GET", "/api/hub/health");
  }

  projects(): Promise<HubResponse> {
    return this.request("GET", "/api/hub/projects");
  }

  /** The project server's worktree registry, through the hub's proxy. */
  workspaces(projectId: string): Promise<HubResponse> {
    return this.request("GET", `/p/${encodeURIComponent(projectId)}/api/workspaces`, undefined, 2_000);
  }

  /**
   * Whether the project's server has the new pages: 404 from one older than
   * them. Asked of the main checkout, since one server answers every worktree
   * and a worktree it no longer knows is a 404 too.
   */
  appPages(projectId: string): Promise<HubResponse> {
    return this.request("GET", dashboardPath({ projectId, worktreeKey: null }, appView()));
  }

  /**
   * Everything one copy of a project shows on its new pages. `etag` is the
   * last answer's: while nothing changed the server answers 304 with no body.
   * 404 from a server older than the pages.
   */
  appState(selection: Selection, etag: string | null, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<HubResponse> {
    return this.request("GET", dashboardPath(selection, "api/app/state"), undefined, timeoutMs, etag);
  }

  /** The admission gate's machine-wide queue (unscoped: every project's entries). */
  queue(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<HubResponse> {
    return this.request("GET", "/api/hub/queue", undefined, timeoutMs);
  }

  /** A project's Live snapshot; addressed to the anchor, it covers every worktree. */
  live(projectId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<HubResponse> {
    return this.request("GET", `/p/${encodeURIComponent(projectId)}/api/live`, undefined, timeoutMs);
  }

  /** `{ id, repoRoot, worktree?, name? }` — the hub starts the project's server from its own binary. */
  register(input: { id: string; repoRoot: string; worktree?: string; name?: string }): Promise<HubResponse> {
    return this.request("POST", "/api/hub/projects", input, 30_000);
  }

  /** Take or renew the hold on new runs (200), or 409 when another holder has it. */
  hold(holder: string, reason: string, ttlMs: number): Promise<HubResponse> {
    return this.request("POST", "/api/hub/hold", { holder, reason, ttlMs });
  }

  /** Release this holder's hold; the queue drains at once. */
  releaseHold(holder: string): Promise<HubResponse> {
    return this.request("DELETE", "/api/hub/hold", { holder });
  }

  /** Whether stopping the hub now would end anything (`quiet`, `holder`, `runs`, `pausedRuns`, …). */
  liveWork(): Promise<HubResponse> {
    return this.request("GET", "/api/hub/live-work", undefined, 10_000);
  }

  /**
   * A single-use landing nonce, or null when the hub has no token (auth off)
   * or will not mint one. The nonce is a credential until spent: never log it.
   */
  async mintNonce(): Promise<string | null> {
    if (!this.#token) return null;
    const { status, body } = await this.request("POST", "/api/auth/nonce");
    const nonce = (body as { nonce?: unknown } | null)?.nonce;
    return status === 200 && typeof nonce === "string" && nonce ? nonce : null;
  }
}
