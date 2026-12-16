/**
 * The Mac app's update at a quiet moment: a pure state machine.
 *
 * The sealed app's hub runs from inside the app bundle, so replacing the
 * bundle under it breaks it. Squirrel.Mac installs whatever it downloaded at
 * the next quit, so nothing is handed to Squirrel until the hub is held (no
 * new run starts) and quiet (nothing runs), and the hub is stopped with
 * `ndx hub stop --for-update` before `quitAndInstall`.
 *
 *   idle → classifying → holding → (asking) → downloading → stopping-hub → installing
 *
 * {@link step} takes the state, an event and the clock, and returns the next
 * state and the effects to run; `src/main/updater.ts` runs them and feeds the
 * results back as events. Nothing here waits, spawns or touches Electron.
 *
 * Rules the transitions keep:
 * - `download` and `stop-hub` are only emitted from a held, quiet hub, or
 *   when the hub is not the app's own (nothing to hold).
 * - Ask mode emits `download` only after the user agreed.
 * - Every way out of a held phase (failure, decline, timeout, quit) emits
 *   `release`; the hold's own expiry ({@link QUIET_TIMING.holdTtlMs}) backs it up.
 * - A hold waits {@link QUIET_TIMING.quietWaitMs} for quiet, then lets the
 *   queue go and tries again {@link QUIET_TIMING.retryAfterMs} later; after
 *   {@link QUIET_TIMING.maxTries} tries it asks the user.
 * - An unanswered question lets the hold go after {@link QUIET_TIMING.promptMs}.
 * - A yes reclassifies the hub and takes a fresh hold before anything is
 *   downloaded: the question can outlive the hold, and a hub can start meanwhile.
 * - A hold refused by `ndx hub stop --for-update` (exit 75) keeps the wait's
 *   deadline and try count, so a hub that keeps refusing is let go on time.
 * - A held download without a completion by {@link QUIET_TIMING.downloadTimeoutMs}
 *   lets the hold go; a completion after that holds again and waits for quiet.
 *   A second such wait after the release, or one for an unheld download, ends
 *   in `idle` with a message, so a later check can offer again; a completion
 *   from `idle` holds and waits for quiet the same way.
 */

/** "Install updates": automatically when agents are quiet (default), or ask first. */
export type InstallMode = "auto" | "ask";
export const INSTALL_MODES: readonly InstallMode[] = ["auto", "ask"];

export function isInstallMode(value: unknown): value is InstallMode {
  return value === "auto" || value === "ask";
}

/** `install`: a new app version. `restart`: the app was replaced under a hub still running from its old runtime. */
export type UpdateJob = "install" | "restart";

/**
 * The running hub, as far as an update cares:
 * - `own`: runs from this app's bundle, so it must stop before the bundle is replaced.
 * - `stale`: runs from this bundle's path, but its runtime is gone (the app was replaced under it).
 * - `other`: the user's own ndx; never held or stopped.
 * - `none`: no hub runs.
 * - `unknown`: it could not be read; try again shortly.
 * - `blocked`: this copy must not update in place (outside Applications, or its signature failed).
 */
export type HubRole = "own" | "stale" | "other" | "none" | "unknown" | "blocked";

export const QUIET_TIMING = {
  /** The hold asked for; it lapses on its own if the app is gone. */
  holdTtlMs: 3 * 60_000,
  renewMs: 60_000,
  /** The driver's tick: live-work is read this often while held. */
  pollMs: 10_000,
  quietWaitMs: 60 * 60_000,
  retryAfterMs: 6 * 60 * 60_000,
  /** A refused or failed hold, or an unreadable hub: try again this soon. */
  shortRetryMs: 5 * 60_000,
  maxTries: 3,
  promptMs: 5 * 60_000,
  /** A held download without Squirrel's completion lets the hold go by then. */
  downloadTimeoutMs: 30 * 60_000,
  /** `quitAndInstall` that has not quit the app by then has failed. */
  installTimeoutMs: 2 * 60_000,
} as const;

export interface LiveCounts {
  runs: number;
  pausedRuns: number;
}

type Common = { version: string; job: UpdateJob };

/** A hold's wait for quiet, carried to the stop so a refusal there keeps its deadline and tries. */
export interface QuietWait {
  since: number;
  tries: number;
  unlimited: boolean;
}

export type QuietPhase =
  | { phase: "idle" }
  | ({ phase: "classifying"; tries: number; consent: boolean } & Common)
  | ({ phase: "holding"; since: number; lastHold: number; tries: number; consent: boolean; unlimited: boolean; live: LiveCounts | null } & Common)
  | ({ phase: "resting"; until: number; tries: number; consent: boolean } & Common)
  /** `busy`: three holds found no quiet moment; asks whether to wait for one with no time limit. */
  | { phase: "asking"; version: string; reason: "install" | "busy"; since: number; held: boolean; lastHold: number }
  /** An unanswered question, left as a menu item; nothing held. */
  | { phase: "waiting-user"; version: string }
  /** "Later": not asked again for this version until `until`. */
  | { phase: "deferred"; version: string; until: number }
  /**
   * `since`: when Squirrel was handed the feed. `late`: the hold was let go
   * for want of a completion; one arriving later holds and waits for quiet.
   * `wait`: the hold's wait, carried to the stop.
   */
  | { phase: "downloading"; version: string; held: boolean; lastHold: number; since: number; late: boolean; wait: QuietWait | null }
  | ({ phase: "stopping-hub"; held: boolean; wait: QuietWait | null } & Common)
  | { phase: "installing"; version: string; since: number; hubStopped: boolean };

export interface QuietState {
  current: QuietPhase;
  /** The version Squirrel has downloaded (and will install at the next quit), or null. */
  downloaded: string | null;
}

export const QUIET_IDLE: QuietState = { current: { phase: "idle" }, downloaded: null };

export type QuietEvent =
  /** A newer version in the feed (`install`), or a hub left running from a replaced bundle (`restart`). */
  | { type: "offer"; version: string; job: UpdateJob; consent?: boolean; manual?: boolean }
  | { type: "classified"; role: HubRole }
  | { type: "hold"; result: "ok" | "refused" | "failed" }
  /** `ours`: the hold in force is this app's. */
  | { type: "live"; quiet: boolean; ours: boolean; runs: number; pausedRuns: number }
  | { type: "live-failed" }
  | { type: "answer"; update: boolean }
  /** The window's or menu's Update now: consent, never a stop of running work. */
  | { type: "update-now" }
  | { type: "not-now" }
  /** Squirrel has `version` and will install it at the next quit, whatever happens next. */
  | { type: "downloaded"; version: string }
  | { type: "download-failed"; message: string }
  /** `stopped`: false when there was no hub of the app's own to stop. */
  | { type: "stopped"; stopped: boolean }
  /** `ndx hub stop --for-update` exited 75: not quiet or not held, nothing changed. */
  | { type: "not-quiet" }
  | { type: "stop-failed"; message: string }
  | { type: "install-failed"; message: string }
  | { type: "tick" }
  | { type: "quit" };

export type QuietEffect =
  | { type: "classify" }
  | { type: "hold" }
  | { type: "release" }
  | { type: "poll" }
  | { type: "ask"; version: string; reason: "install" | "busy" }
  | { type: "cancel-ask" }
  | { type: "download"; version: string }
  | { type: "stop-hub" }
  | { type: "install"; version: string; hubStopped: boolean }
  | { type: "start-hub" }
  | { type: "inform"; message: string; detail: string };

export interface StepContext {
  now: number;
  mode: InstallMode;
}

export interface StepResult {
  state: QuietState;
  effects: QuietEffect[];
}

/** The start of the next local calendar day. */
export function nextDay(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

/** Whether this app holds new runs in `phase`. */
export function holdsRuns(phase: QuietPhase): boolean {
  switch (phase.phase) {
    case "holding":
      return true;
    case "asking":
    case "downloading":
    case "stopping-hub":
      return phase.held;
    default:
      return false;
  }
}

export function step(state: QuietState, event: QuietEvent, ctx: StepContext): StepResult {
  const { now, mode } = ctx;
  const p = state.current;
  const to = (current: QuietPhase, ...effects: QuietEffect[]): StepResult => ({ state: { ...state, current }, effects });
  const same = (): StepResult => ({ state, effects: [] });
  const release = (): QuietEffect[] => (holdsRuns(p) ? [{ type: "release" }] : []);
  /** "Later": nothing held, not asked again for `version` until tomorrow. `answered`: the question is already closed. */
  const defer = (version: string, answered = false): StepResult =>
    to({ phase: "deferred", version, until: nextDay(now) }, ...(p.phase === "asking" && !answered ? [{ type: "cancel-ask" } as const] : []), ...release());
  const classify = (version: string, job: UpdateJob, tries: number, consent: boolean): StepResult =>
    to({ phase: "classifying", version, job, tries, consent }, { type: "classify" });
  const hold = (version: string, job: UpdateJob, wait: QuietWait, consent: boolean): StepResult =>
    to({ phase: "holding", version, job, ...wait, lastHold: now, consent, live: null }, { type: "hold" });
  const fresh = (tries: number, unlimited = false): QuietWait => ({ since: now, tries, unlimited });
  /** Quiet and held, or nothing to hold: on to the download, or straight to the stop when Squirrel has it already. */
  const proceed = (version: string, job: UpdateJob, held: boolean, wait: QuietWait | null): StepResult => {
    if (job === "restart" || state.downloaded === version) return to({ phase: "stopping-hub", version, job, held, wait }, { type: "stop-hub" });
    return to({ phase: "downloading", version, held, lastHold: now, since: now, late: false, wait }, { type: "download", version });
  };

  if (event.type === "downloaded") {
    const downloaded: QuietState = { ...state, downloaded: event.version };
    // Idle: a download given up on finished after all. Squirrel installs it at the next quit, so hold, wait for quiet and stop the hub first.
    if (p.phase === "idle") return { state: { current: { phase: "classifying", version: event.version, job: "install", tries: 0, consent: true }, downloaded: event.version }, effects: [{ type: "classify" }] };
    if (p.phase !== "downloading" || p.version !== event.version) return { state: downloaded, effects: [] };
    // Late: the hold was let go and work may have started since, so hold again and wait for quiet.
    if (p.late) return { state: { current: { phase: "classifying", version: p.version, job: "install", tries: 0, consent: true }, downloaded: event.version }, effects: [{ type: "classify" }] };
    return { state: { current: { phase: "stopping-hub", version: p.version, job: "install", held: p.held, wait: p.wait }, downloaded: event.version }, effects: [{ type: "stop-hub" }] };
  }
  if (event.type === "quit") return to({ phase: "idle" }, ...(p.phase === "asking" ? [{ type: "cancel-ask" } as const] : []), ...release());

  switch (p.phase) {
    case "idle":
      if (event.type === "offer") return classify(event.version, event.job, 0, event.consent === true);
      return same();

    case "deferred":
    case "waiting-user":
      // A newer version, the day after "Later", or the user's own check starts again.
      if (event.type === "offer" && (event.version !== p.version || event.manual === true || (p.phase === "deferred" && now >= p.until))) {
        return classify(event.version, event.job, 0, event.consent === true);
      }
      if (event.type === "update-now") return classify(p.version, "install", 0, true);
      if (event.type === "not-now" && p.phase === "waiting-user") return defer(p.version);
      return same();

    case "classifying":
      if (event.type !== "classified") return same();
      switch (event.role) {
        case "blocked":
          return to({ phase: "idle" });
        case "unknown":
          return to({ phase: "resting", version: p.version, job: p.job, until: now + QUIET_TIMING.shortRetryMs, tries: p.tries, consent: p.consent });
        case "own":
        case "stale":
          return hold(p.version, p.job, fresh(p.tries), p.consent);
        case "other":
        case "none":
          // Nothing to hold or stop: the app just updates itself.
          if (p.job === "restart") return to({ phase: "idle" });
          if (p.consent || mode === "auto" || state.downloaded === p.version) return proceed(p.version, p.job, false, null);
          return to({ phase: "asking", version: p.version, reason: "install", since: now, held: false, lastHold: now }, { type: "ask", version: p.version, reason: "install" });
      }
      return same();

    case "resting":
      if (event.type === "tick" && now >= p.until) return classify(p.version, p.job, p.tries, p.consent);
      if (event.type === "update-now") return classify(p.version, p.job, 0, true);
      if (event.type === "not-now") return defer(p.version);
      return same();

    case "holding": {
      if (event.type === "hold") {
        if (event.result === "ok") return same();
        // Another holder, or the hub did not answer: let it be and come back.
        return to({ phase: "resting", version: p.version, job: p.job, until: now + QUIET_TIMING.shortRetryMs, tries: p.tries, consent: p.consent }, ...(event.result === "failed" ? [{ type: "release" } as const] : []));
      }
      if (event.type === "tick") {
        if (!p.unlimited && now - p.since >= QUIET_TIMING.quietWaitMs) {
          const tries = p.tries + 1;
          if (tries >= QUIET_TIMING.maxTries && p.job === "install") {
            return to({ phase: "asking", version: p.version, reason: "busy", since: now, held: false, lastHold: now }, { type: "release" }, { type: "ask", version: p.version, reason: "busy" });
          }
          return to({ phase: "resting", version: p.version, job: p.job, until: now + QUIET_TIMING.retryAfterMs, tries, consent: p.consent }, { type: "release" });
        }
        const renew = now - p.lastHold >= QUIET_TIMING.renewMs;
        return to({ ...p, lastHold: renew ? now : p.lastHold }, ...(renew ? [{ type: "hold" } as const] : []), { type: "poll" });
      }
      if (event.type === "live") {
        const live = { runs: event.runs, pausedRuns: event.pausedRuns };
        // The hold lapsed or was never ours: take it again before reading quiet as ours.
        if (!event.ours) return to({ ...p, live, lastHold: now }, { type: "hold" });
        if (!event.quiet) return to({ ...p, live });
        if (p.job === "restart" || p.consent || mode === "auto" || state.downloaded === p.version) {
          return proceed(p.version, p.job, true, { since: p.since, tries: p.tries, unlimited: p.unlimited });
        }
        return to({ phase: "asking", version: p.version, reason: "install", since: now, held: true, lastHold: p.lastHold }, { type: "ask", version: p.version, reason: "install" });
      }
      if (event.type === "live-failed") return to({ ...p, live: null });
      if (event.type === "update-now") return to({ ...p, consent: true }, { type: "poll" });
      if (event.type === "not-now" && p.job === "install") return defer(p.version);
      return same();
    }

    case "asking": {
      if (event.type === "answer" || event.type === "update-now") {
        const agreed = event.type === "update-now" || event.update;
        const cancel: QuietEffect[] = event.type === "update-now" ? [{ type: "cancel-ask" }] : [];
        if (!agreed) return defer(p.version, true);
        if (p.reason === "busy") {
          // Wait for quiet with no time limit; running tasks still finish first.
          const r = hold(p.version, "install", fresh(0, true), true);
          return { state: r.state, effects: [...cancel, ...r.effects] };
        }
        // The question may have outlived the hold, or a hub started meanwhile:
        // keep the yes, then read whose hub runs, hold it and read quiet again.
        const r = classify(p.version, "install", 0, true);
        return { state: r.state, effects: [...cancel, ...r.effects] };
      }
      if (event.type === "not-now") return defer(p.version);
      if (event.type === "tick") {
        if (now - p.since >= QUIET_TIMING.promptMs) return to({ phase: "waiting-user", version: p.version }, { type: "cancel-ask" }, ...release());
        if (p.held && now - p.lastHold >= QUIET_TIMING.renewMs) return to({ ...p, lastHold: now }, { type: "hold" });
      }
      return same();
    }

    case "downloading":
      if (event.type === "download-failed") {
        return to({ phase: "idle" }, ...release(), { type: "inform", message: "The update could not be downloaded", detail: `${event.message || "Unknown error."} Work carries on with this version; the app tries again later.` });
      }
      if (event.type === "tick") {
        if (now - p.since >= QUIET_TIMING.downloadTimeoutMs) {
          // A held download first lets the queue go and waits once more; a completion
          // meanwhile holds again first. Unheld, or after that second wait, it gives up.
          if (p.held) return to({ ...p, held: false, late: true, since: now }, { type: "release" });
          return to({ phase: "idle" }, { type: "inform", message: "The update did not finish downloading", detail: "Work carries on with this version; the app tries again later." });
        }
        if (p.held && now - p.lastHold >= QUIET_TIMING.renewMs) return to({ ...p, lastHold: now }, { type: "hold" });
      }
      return same();

    case "stopping-hub":
      if (event.type === "stopped") {
        if (p.job === "restart") return to({ phase: "idle" }, ...(event.stopped ? [{ type: "start-hub" } as const] : []), ...(event.stopped ? [] : release()));
        return to({ phase: "installing", version: p.version, since: now, hubStopped: event.stopped }, { type: "install", version: p.version, hubStopped: event.stopped });
      }
      // The same wait again: its deadline and tries go on, so a hub that keeps refusing is let go on time.
      if (event.type === "not-quiet") return hold(p.version, p.job, p.wait ?? fresh(0), true);
      if (event.type === "stop-failed") {
        return to(
          { phase: "resting", version: p.version, job: p.job, until: now + QUIET_TIMING.retryAfterMs, tries: 0, consent: true },
          ...release(),
          { type: "inform", message: "The update is waiting", detail: `The n-dx hub could not be stopped for it (${event.message}). Work carries on with this version.` },
        );
      }
      return same();

    case "installing":
      if (event.type === "install-failed" || (event.type === "tick" && now - p.since >= QUIET_TIMING.installTimeoutMs)) {
        const message = event.type === "install-failed" ? event.message : "the app did not restart";
        return to(
          { phase: "idle" },
          ...(p.hubStopped ? [{ type: "start-hub" } as const] : []),
          { type: "inform", message: "The update was not installed", detail: `${message}. ${p.hubStopped ? "The n-dx hub is starting again on this version, with its queue." : "Work carries on with this version."}` },
        );
      }
      return same();
  }
}

/**
 * Whether quitting now could let Squirrel replace the bundle under a hub
 * still running from it: it has a download and the hub was not stopped for it.
 */
export function quitNeedsHubStop(state: QuietState): boolean {
  const p = state.current;
  return state.downloaded !== null && !(p.phase === "installing" && p.hubStopped);
}

/** What the window and the menu say about an update in progress; null when there is nothing to say. */
export interface UpdateStatus {
  version: string;
  text: string;
  /** Update now: skip the question (never stops a running task). */
  canUpdateNow: boolean;
  /** Not now: let the queue go and wait until tomorrow. */
  canPutOff: boolean;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function updateStatus(state: QuietState, mode: InstallMode): UpdateStatus | null {
  const p = state.current;
  switch (p.phase) {
    case "holding": {
      if (p.job === "restart") return { version: p.version, text: "The n-dx hub restarts on the app's new version once running tasks finish. New tasks are paused.", canUpdateNow: false, canPutOff: false };
      const waiting =
        p.live === null
          ? "Waiting for running tasks to finish."
          : p.live.runs > 0
            ? `Waiting for ${plural(p.live.runs, "task", "tasks")} to finish.`
            : p.live.pausedRuns > 0
              ? `Waiting for ${plural(p.live.pausedRuns, "paused loop", "paused loops")} to be queued.`
              : "Waiting for the hub to finish what it is doing.";
      return { version: p.version, text: `Update ready. ${waiting} New tasks are paused.`, canUpdateNow: !(p.consent || mode === "auto"), canPutOff: true };
    }
    case "asking":
      return {
        version: p.version,
        text: p.reason === "busy" ? `Version ${p.version} is waiting: running tasks did not finish in three tries.` : `Version ${p.version} is ready to install.${p.held ? " New tasks are paused." : ""}`,
        canUpdateNow: true,
        canPutOff: true,
      };
    case "waiting-user":
      return { version: p.version, text: `Version ${p.version} is ready to install.`, canUpdateNow: true, canPutOff: true };
    case "resting":
      return p.job === "install" ? { version: p.version, text: `Version ${p.version} waits for a quiet moment. Work carries on meanwhile.`, canUpdateNow: !(p.consent || mode === "auto"), canPutOff: true } : null;
    case "downloading":
      return { version: p.version, text: `Downloading version ${p.version}.${p.held ? " New tasks are paused." : ""}`, canUpdateNow: false, canPutOff: false };
    case "stopping-hub":
      return { version: p.version, text: p.job === "restart" ? "Restarting the n-dx hub." : `Installing version ${p.version}.`, canUpdateNow: false, canPutOff: false };
    case "installing":
      return { version: p.version, text: `Installing version ${p.version}.`, canUpdateNow: false, canPutOff: false };
    default:
      return null;
  }
}

export interface HubIdentity {
  /** Health's `execPath` (token only), or null when the hub reports none. */
  execPath: string | null;
  /** Health's `build.packageRoot`, or null. */
  packageRoot: string | null;
}

/** The hub's executable and package root from a `/api/hub/health` answer. */
export function parseHubIdentity(body: unknown): HubIdentity {
  const health = (body ?? {}) as { execPath?: unknown; build?: { packageRoot?: unknown } | null };
  const execPath = typeof health.execPath === "string" && health.execPath ? health.execPath : null;
  const root = health.build?.packageRoot;
  return { execPath, packageRoot: typeof root === "string" && root ? root : null };
}

function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir.replace(/\/+$/, "")}/`);
}

/**
 * Whose hub this is, from what it says it runs: `own` when its executable or
 * package root is inside `appBundle`, `stale` when it is but its package root
 * no longer exists (the app was replaced under it), otherwise `other`.
 * @param exists whether a path exists now
 */
export function classifyHub(identity: HubIdentity, appBundle: string, exists: (path: string) => boolean): "own" | "stale" | "other" {
  const fromBundle = (identity.execPath !== null && inside(identity.execPath, appBundle)) || (identity.packageRoot !== null && inside(identity.packageRoot, appBundle));
  if (!fromBundle) return "other";
  return identity.packageRoot !== null && !exists(identity.packageRoot) ? "stale" : "own";
}
