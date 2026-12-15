/**
 * The running hub as the Mac's quiet-moment update sees it ({@link UpdateHub}):
 * whose it is, the hold, its live work, and the two commands that stop and
 * start it. No Electron import; desktop.ts passes in what it needs.
 *
 * Whose hub it is comes from what the hub says it runs (`/api/hub/health`:
 * `execPath` with the token, `build.packageRoot`), never a guess: only a hub
 * running from this app's bundle is held or stopped. A hub started by the
 * user's own ndx is left alone.
 */

import { classifyHub, parseHubIdentity, type HubRole } from "../shared/quiet-update.js";
import type { HubLocation } from "./connection.js";
import type { SpawnEnv } from "./hub-launch.js";
import type { HubStopResult, LiveWork, UpdateHub } from "./updater.js";

/** Who holds new runs during an update, as the hub and `ndx hub stop --for-update` see it. */
export const UPDATE_HOLDER = "n-dx-desktop-update";

/** Exit code of `ndx hub stop --for-update` that refused and changed nothing (core's HUB_NOT_QUIET_EXIT). */
export const HUB_NOT_QUIET_EXIT = 75;

export interface UpdateHubDeps {
  /** True when this copy must not update in place (outside Applications, or its signature failed); offers what helps. */
  blocked(): Promise<boolean>;
  locate(): Promise<HubLocation>;
  /** `<name>.app`. */
  appBundle: string;
  exists(path: string): boolean;
  /** The sealed `ndx` and the environment it runs with; null when it cannot be run. */
  ndx(): Promise<{ bin: string; env: SpawnEnv } | null>;
  /** The `--port` a launch asked for, passed to `ndx hub start`; null for the configured one. */
  hubPort: number | null;
  run(bin: string, args: readonly string[], env: SpawnEnv): Promise<number | null>;
  setResumeAfterUpdate(on: boolean): void;
  /** After `ndx hub start`: connect to the hub again. */
  onStarted(): void;
  log?(line: string): void;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** `/api/hub/live-work`'s answer for {@link UPDATE_HOLDER}; null when it is not one. */
export function parseLiveWork(body: unknown): LiveWork | null {
  const work = body as { quiet?: unknown; held?: unknown; holder?: unknown; runs?: unknown; pausedRuns?: unknown } | null;
  if (!work || typeof work.quiet !== "boolean") return null;
  return { quiet: work.quiet, ours: work.held === true && work.holder === UPDATE_HOLDER, runs: count(work.runs), pausedRuns: count(work.pausedRuns) };
}

export class DesktopUpdateHub implements UpdateHub {
  readonly #deps: UpdateHubDeps;

  constructor(deps: UpdateHubDeps) {
    this.#deps = deps;
  }

  blocked(): Promise<boolean> {
    return this.#deps.blocked();
  }

  async role(): Promise<Exclude<HubRole, "blocked">> {
    return (await this.#role()).role;
  }

  async #role(): Promise<{ role: Exclude<HubRole, "blocked">; port: number | null }> {
    const location = await this.#deps.locate();
    if (location.kind === "absent") return { role: "none", port: null };
    if (location.kind === "unresponsive") return { role: "unknown", port: null };
    const health = await location.client.health();
    if (health.status !== 200) return { role: "unknown", port: null };
    return { role: classifyHub(parseHubIdentity(health.body), this.#deps.appBundle, this.#deps.exists), port: location.client.port };
  }

  async hold(ttlMs: number): Promise<"ok" | "refused" | "failed"> {
    const location = await this.#deps.locate();
    if (location.kind !== "found") return "failed";
    const { status } = await location.client.hold(UPDATE_HOLDER, "n-dx Desktop is installing an update", ttlMs);
    return status === 200 ? "ok" : status === 409 ? "refused" : "failed";
  }

  async release(): Promise<void> {
    const location = await this.#deps.locate();
    if (location.kind !== "found") return;
    const { status } = await location.client.releaseHold(UPDATE_HOLDER);
    if (status !== 200) this.#deps.log?.(`n-dx desktop: releasing the update hold answered HTTP ${status || "unreachable"}; it lapses on its own`);
  }

  async liveWork(): Promise<LiveWork | null> {
    const location = await this.#deps.locate();
    if (location.kind !== "found") return null;
    const { status, body } = await location.client.liveWork();
    return status === 200 ? parseLiveWork(body) : null;
  }

  async stopForUpdate(): Promise<HubStopResult> {
    const { role, port } = await this.#role();
    if (role === "none" || role === "other") return "no-hub";
    if (role === "unknown" || port === null) return { failed: "the hub could not be read" };
    const ndx = await this.#deps.ndx();
    if (!ndx) return { failed: "the app's own ndx could not be run" };
    const code = await this.#deps.run(ndx.bin, ["hub", "stop", "--for-update", `--holder=${UPDATE_HOLDER}`, `--port=${port}`], ndx.env);
    if (code === 0) return "stopped";
    if (code === HUB_NOT_QUIET_EXIT) return "not-quiet";
    return { failed: code === null ? "ndx hub stop did not finish" : `ndx hub stop exited ${code}` };
  }

  async start(): Promise<void> {
    const ndx = await this.#deps.ndx();
    if (!ndx) {
      this.#deps.log?.("n-dx desktop: the hub cannot be started: the app's own ndx could not be run");
      this.#deps.onStarted();
      return;
    }
    const port = this.#deps.hubPort;
    const code = await this.#deps.run(ndx.bin, ["hub", "start", ...(port === null ? [] : [`--port=${port}`])], ndx.env);
    if (code !== 0) this.#deps.log?.(`n-dx desktop: ndx hub start ${code === null ? "did not finish" : `exited ${code}`}`);
    this.#deps.onStarted();
  }

  setResumeAfterUpdate(on: boolean): void {
    this.#deps.setResumeAfterUpdate(on);
  }
}
