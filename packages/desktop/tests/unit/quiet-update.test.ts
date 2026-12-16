import { describe, expect, it } from "vitest";

import {
  QUIET_IDLE,
  QUIET_TIMING,
  classifyHub,
  holdsRuns,
  nextDay,
  parseHubIdentity,
  quitNeedsHubStop,
  step,
  updateStatus,
  type InstallMode,
  type QuietEffect,
  type QuietEvent,
  type QuietState,
} from "../../src/shared/quiet-update.js";

const T0 = new Date(2026, 11, 15, 10, 0, 0).getTime();
const MIN = 60_000;

/** Runs events in order from idle, returning the state and every effect emitted. */
function run(events: Array<QuietEvent | { at: number }>, mode: InstallMode = "auto", start: QuietState = QUIET_IDLE) {
  let state = start;
  let now = T0;
  const effects: QuietEffect[] = [];
  for (const e of events) {
    if ("at" in e) {
      now = T0 + e.at;
      continue;
    }
    const r = step(state, e, { now, mode });
    state = r.state;
    effects.push(...r.effects);
  }
  return { state, effects, types: effects.map((e) => e.type) };
}

const offer: QuietEvent = { type: "offer", version: "1.2.0", job: "install" };
const own: QuietEvent = { type: "classified", role: "own" };
const quiet: QuietEvent = { type: "live", quiet: true, ours: true, runs: 0, pausedRuns: 0 };
const busy: QuietEvent = { type: "live", quiet: false, ours: true, runs: 2, pausedRuns: 0 };

describe("automatic mode, the app's own hub", () => {
  it("holds as soon as an update is available, and downloads only once quiet", () => {
    const waiting = run([offer, own, { type: "hold", result: "ok" }, { type: "tick" }, busy]);
    expect(waiting.types).toEqual(["classify", "hold", "poll"]);
    expect(waiting.state.current.phase).toBe("holding");
    expect(updateStatus(waiting.state, "auto")).toMatchObject({ text: "Update ready. Waiting for 2 tasks to finish. New tasks are paused.", canUpdateNow: false, canPutOff: true });

    const done = run([offer, own, { type: "tick" }, busy, { type: "tick" }, quiet, { type: "downloaded", version: "1.2.0" }, { type: "stopped", stopped: true }]);
    expect(done.types).toEqual(["classify", "hold", "poll", "poll", "download", "stop-hub", "install"]);
    expect(done.effects.at(-1)).toEqual({ type: "install", version: "1.2.0", hubStopped: true });
    expect(done.state.downloaded).toBe("1.2.0");
  });

  it("renews the hold while it waits, asks or downloads", () => {
    const r = run([offer, own, { at: QUIET_TIMING.renewMs }, { type: "tick" }, quiet, { at: 2 * QUIET_TIMING.renewMs }, { type: "tick" }]);
    expect(r.types).toEqual(["classify", "hold", "hold", "poll", "download", "hold"]);
    expect(r.state.current).toMatchObject({ phase: "downloading", held: true });
  });

  it("takes the hold again when live work names another holder or none", () => {
    const r = run([offer, own, { type: "tick" }, { type: "live", quiet: true, ours: false, runs: 0, pausedRuns: 0 }]);
    expect(r.types).toEqual(["classify", "hold", "poll", "hold"]);
    expect(r.state.current.phase).toBe("holding");
  });

  it("goes back to waiting when ndx hub stop --for-update refuses, without downloading again", () => {
    const r = run([offer, own, quiet, { type: "downloaded", version: "1.2.0" }, { type: "not-quiet" }, { type: "tick" }, quiet]);
    expect(r.types).toEqual(["classify", "hold", "download", "stop-hub", "hold", "poll", "stop-hub"]);
  });

  it("keeps the wait's deadline and tries across the stop's refusals, and lets go on time", () => {
    const hour = QUIET_TIMING.quietWaitMs;
    // The second wait (tries 1) starts at `second`; the stop refuses again and again within it.
    const second = hour + QUIET_TIMING.retryAfterMs;
    const refusing: Array<QuietEvent | { at: number }> = [offer, own, { at: hour }, { type: "tick" }, { at: second }, { type: "tick" }, own];
    for (const at of [10, 20, 30, 40, 50]) refusing.push({ at: second + at * MIN }, quiet, { type: "downloaded", version: "1.2.0" }, { type: "not-quiet" });
    const r = run(refusing);
    expect(r.state.current).toMatchObject({ phase: "holding", since: T0 + second, tries: 1 });
    const due = run([{ at: second + hour }, { type: "tick" }], "auto", r.state);
    expect(due.types).toEqual(["release"]);
    expect(due.state.current).toMatchObject({ phase: "resting", tries: 2, until: T0 + second + hour + QUIET_TIMING.retryAfterMs });
  });

  it("lets the hold go when a download has no completion in time, and holds and reads quiet again for a late one", () => {
    const downloading = run([offer, own, quiet]);
    const almost = run([{ at: QUIET_TIMING.downloadTimeoutMs - 1 }, { type: "tick" }], "auto", downloading.state);
    expect(holdsRuns(almost.state.current)).toBe(true);
    const stalled = run([{ at: QUIET_TIMING.downloadTimeoutMs }, { type: "tick" }], "auto", downloading.state);
    expect(stalled.types).toEqual(["release"]);
    expect(holdsRuns(stalled.state.current)).toBe(false);
    // Nothing more is held or renewed while it waits for Squirrel, for a second wait.
    expect(run([{ at: 2 * QUIET_TIMING.downloadTimeoutMs - 1 }, { type: "tick" }], "auto", stalled.state).types).toEqual([]);

    const late = run([{ type: "downloaded", version: "1.2.0" }, own, busy], "auto", stalled.state);
    expect(late.types).toEqual(["classify", "hold"]);
    expect(late.types).not.toContain("stop-hub");
    expect(late.state.downloaded).toBe("1.2.0");
    // Quiet again: straight to the stop, without a second download.
    expect(run([quiet], "auto", late.state).types).toEqual(["stop-hub"]);
  });

  it("ends in idle with a message when the download is still missing after the hold was let go, so a later check can offer again", () => {
    const stalled = run([{ at: QUIET_TIMING.downloadTimeoutMs }, { type: "tick" }], "auto", run([offer, own, quiet]).state);
    const gaveUp = run([{ at: 2 * QUIET_TIMING.downloadTimeoutMs }, { type: "tick" }], "auto", stalled.state);
    expect(gaveUp.types).toEqual(["inform"]);
    expect(gaveUp.state.current).toEqual({ phase: "idle" });
    expect(run([offer], "auto", gaveUp.state).types).toEqual(["classify"]);
  });

  it("ends in idle with a message when a download that was never held has no completion in time", () => {
    const unheld = run([offer, { type: "classified", role: "none" }]);
    expect(unheld.state.current).toMatchObject({ phase: "downloading", held: false });
    expect(run([{ at: QUIET_TIMING.downloadTimeoutMs - 1 }, { type: "tick" }], "auto", unheld.state).types).toEqual([]);
    const gaveUp = run([{ at: QUIET_TIMING.downloadTimeoutMs }, { type: "tick" }], "auto", unheld.state);
    expect(gaveUp.types).toEqual(["inform"]);
    expect(gaveUp.state.current).toEqual({ phase: "idle" });
  });

  it("a download that finishes after the app gave up holds and waits for quiet, then installs", () => {
    const unheld = run([offer, { type: "classified", role: "none" }]);
    const idle = run([{ at: QUIET_TIMING.downloadTimeoutMs }, { type: "tick" }], "auto", unheld.state);
    const late = run([{ type: "downloaded", version: "1.2.0" }, own], "auto", idle.state);
    expect(late.types).toEqual(["classify", "hold"]);
    expect(run([quiet], "auto", late.state).types).toEqual(["stop-hub"]);
  });

  it("gives the hold up after an hour without quiet, tries again six hours later, and asks after three tries", () => {
    const hour = QUIET_TIMING.quietWaitMs;
    const later = QUIET_TIMING.retryAfterMs;
    const first = run([offer, own, { at: hour }, { type: "tick" }]);
    expect(first.types.slice(-1)).toEqual(["release"]);
    expect(first.state.current).toMatchObject({ phase: "resting", tries: 1, until: T0 + hour + later });

    const events: Array<QuietEvent | { at: number }> = [offer, own];
    let at = 0;
    for (let i = 0; i < 3; i++) {
      at += hour;
      events.push({ at }, { type: "tick" });
      if (i < 2) {
        at += later;
        events.push({ at }, { type: "tick" }, own);
      }
    }
    const third = run(events);
    expect(third.state.current).toMatchObject({ phase: "asking", reason: "busy", held: false });
    expect(third.types.filter((t) => t === "release")).toHaveLength(3);
    expect(third.effects.at(-1)).toEqual({ type: "ask", version: "1.2.0", reason: "busy" });

    // Agreeing waits for quiet with no time limit.
    const agreed = run([{ type: "answer", update: true }, { at: 10 * hour }, { type: "tick" }], "auto", third.state);
    expect(agreed.state.current).toMatchObject({ phase: "holding", unlimited: true });
    expect(agreed.types).toEqual(["hold", "hold", "poll"]);
  });

  it("lets go and waits a little when another holder has the hold or the hub does not answer", () => {
    const refused = run([offer, own, { type: "hold", result: "refused" }]);
    expect(refused.types).toEqual(["classify", "hold"]);
    expect(refused.state.current).toMatchObject({ phase: "resting", until: T0 + QUIET_TIMING.shortRetryMs });
    const failed = run([offer, own, { type: "hold", result: "failed" }]);
    expect(failed.types.at(-1)).toBe("release");
  });
});

describe("ask mode", () => {
  it("asks once quiet and downloads nothing before the answer", () => {
    const r = run([offer, own, busy, quiet], "ask");
    expect(r.types).toEqual(["classify", "hold", "ask"]);
    expect(r.state.current).toMatchObject({ phase: "asking", held: true });
    // A yes reads the hub, holds and reads quiet again before the download.
    const yes = run([{ type: "answer", update: true }, own, quiet], "ask", r.state);
    expect(yes.types).toEqual(["classify", "hold", "download"]);
  });

  it("a yes after the hold's renewal failed holds again and waits for quiet before downloading", () => {
    const asked = run([offer, own, quiet, { at: QUIET_TIMING.renewMs }, { type: "tick" }, { type: "hold", result: "failed" }], "ask");
    expect(asked.state.current.phase).toBe("asking");
    const yes = run([{ at: QUIET_TIMING.holdTtlMs + 1 }, { type: "answer", update: true }, own, { type: "hold", result: "ok" }, busy], "ask", asked.state);
    expect(yes.types).toEqual(["classify", "hold"]);
    expect(yes.state.current).toMatchObject({ phase: "holding", consent: true });
    expect(run([quiet], "ask", yes.state).types).toEqual(["download"]);
  });

  it("a yes after the app's own hub started while the question was open holds it first", () => {
    const asked = run([offer, { type: "classified", role: "none" }], "ask");
    expect(asked.state.current).toMatchObject({ phase: "asking", held: false });
    const yes = run([{ type: "answer", update: true }, own, busy], "ask", asked.state);
    expect(yes.types).toEqual(["classify", "hold"]);
    expect(yes.types).not.toContain("download");
    expect(run([quiet], "ask", yes.state).types).toEqual(["download"]);
  });

  it("Later releases the hold and does not ask again for that version until the next day", () => {
    const asked = run([offer, own, quiet], "ask");
    const later = run([{ type: "answer", update: false }], "ask", asked.state);
    expect(later.types).toEqual(["release"]);
    expect(later.state.current).toEqual({ phase: "deferred", version: "1.2.0", until: nextDay(T0) });
    expect(run([offer], "ask", later.state).types).toEqual([]);
    expect(run([{ at: nextDay(T0) - T0 }, offer], "ask", later.state).types).toEqual(["classify"]);
    // A newer version, or the user's own check, starts again at once.
    expect(run([{ ...offer, version: "1.3.0" }], "ask", later.state).types).toEqual(["classify"]);
    expect(run([{ ...offer, manual: true }], "ask", later.state).types).toEqual(["classify"]);
  });

  it("an unanswered question lets the hold go after five minutes and becomes a menu item", () => {
    const asked = run([offer, own, quiet], "ask");
    const almost = run([{ at: QUIET_TIMING.promptMs - 1 }, { type: "tick" }], "ask", asked.state);
    expect(almost.state.current.phase).toBe("asking");
    const r = run([{ at: QUIET_TIMING.promptMs }, { type: "tick" }], "ask", asked.state);
    expect(r.types).toEqual(["cancel-ask", "release"]);
    expect(r.state.current).toEqual({ phase: "waiting-user", version: "1.2.0" });
    expect(holdsRuns(r.state.current)).toBe(false);
    expect(updateStatus(r.state, "ask")).toMatchObject({ canUpdateNow: true });
    // From the menu: hold again, and install without asking once quiet.
    const now = run([{ type: "update-now" }, own, quiet], "ask", r.state);
    expect(now.types).toEqual(["classify", "hold", "download"]);
  });

  it("Update now while waiting skips the question but stops nothing", () => {
    const waiting = run([offer, own, busy], "ask");
    expect(updateStatus(waiting.state, "ask")?.canUpdateNow).toBe(true);
    const r = run([{ type: "update-now" }, busy, quiet], "ask", waiting.state);
    expect(r.types).toEqual(["poll", "download"]);
  });
});

describe("a hub that is not the app's own", () => {
  it("is never held or stopped: the app just updates itself", () => {
    for (const role of ["other", "none"] as const) {
      const r = run([offer, { type: "classified", role }, { type: "downloaded", version: "1.2.0" }, { type: "stopped", stopped: false }]);
      expect(r.types).toEqual(["classify", "download", "stop-hub", "install"]);
      expect(r.types).not.toContain("hold");
      expect(r.effects.at(-1)).toEqual({ type: "install", version: "1.2.0", hubStopped: false });
    }
  });

  it("asks first in ask mode, holding nothing", () => {
    const r = run([offer, { type: "classified", role: "other" }], "ask");
    expect(r.types).toEqual(["classify", "ask"]);
    expect(holdsRuns(r.state.current)).toBe(false);
  });

  it("does nothing when the copy cannot update in place, and waits when the hub cannot be read", () => {
    expect(run([offer, { type: "classified", role: "blocked" }]).state.current.phase).toBe("idle");
    const unknown = run([offer, { type: "classified", role: "unknown" }, { at: QUIET_TIMING.shortRetryMs }, { type: "tick" }]);
    expect(unknown.types).toEqual(["classify", "classify"]);
  });
});

describe("failures, declines and quitting release the hold", () => {
  it("a failed download", () => {
    const r = run([offer, own, quiet, { type: "download-failed", message: "offline" }]);
    expect(r.types.slice(-2)).toEqual(["release", "inform"]);
    expect(r.state.current.phase).toBe("idle");
  });

  it("a failed stop, which tries again later", () => {
    const r = run([offer, own, quiet, { type: "downloaded", version: "1.2.0" }, { type: "stop-failed", message: "exit 1" }]);
    expect(r.types.slice(-2)).toEqual(["release", "inform"]);
    expect(r.state.current).toMatchObject({ phase: "resting", consent: true });
  });

  it("Not now from the window", () => {
    const r = run([offer, own, busy, { type: "not-now" }]);
    expect(r.types.at(-1)).toBe("release");
    expect(r.state.current.phase).toBe("deferred");
  });

  it("quitting, from every held phase", () => {
    const held = [
      run([offer, own]).state,
      run([offer, own, quiet], "ask").state,
      run([offer, own, quiet]).state,
    ];
    for (const state of held) {
      expect(holdsRuns(state.current)).toBe(true);
      const r = run([{ type: "quit" }], "auto", state);
      expect(r.types).toContain("release");
      expect(r.state.current.phase).toBe("idle");
    }
  });
});

describe("installing", () => {
  it("starts the stopped hub again when installing fails, so the queue resumes on this version", () => {
    const installing = run([offer, own, quiet, { type: "downloaded", version: "1.2.0" }, { type: "stopped", stopped: true }]).state;
    const failed = run([{ type: "install-failed", message: "no" }], "auto", installing);
    expect(failed.types).toEqual(["start-hub", "inform"]);
    const silent = run([{ at: QUIET_TIMING.installTimeoutMs }, { type: "tick" }], "auto", installing);
    expect(silent.types).toEqual(["start-hub", "inform"]);
    // With no hub of its own stopped, there is nothing to start.
    const other = run([offer, { type: "classified", role: "other" }, { type: "downloaded", version: "1.2.0" }, { type: "stopped", stopped: false }, { type: "install-failed", message: "no" }]);
    expect(other.types.at(-1)).toBe("inform");
    expect(other.types).not.toContain("start-hub");
  });

  it("knows when a quit could let Squirrel replace the bundle under a running hub", () => {
    expect(quitNeedsHubStop(run([offer, own]).state)).toBe(false);
    const downloaded = run([offer, own, quiet, { type: "downloaded", version: "1.2.0" }]).state;
    expect(quitNeedsHubStop(downloaded)).toBe(true);
    expect(quitNeedsHubStop(run([{ type: "stopped", stopped: true }], "auto", downloaded).state)).toBe(false);
    // A download that lands after the flow moved on still counts.
    expect(run([{ type: "downloaded", version: "1.2.0" }]).state.downloaded).toBe("1.2.0");
  });
});

describe("restarting a hub left running from a replaced bundle", () => {
  it("holds, waits for quiet, stops and starts it, without Squirrel or a question", () => {
    const r = run([{ type: "offer", version: "1.2.0", job: "restart", consent: true }, { type: "classified", role: "stale" }, busy, quiet, { type: "stopped", stopped: true }], "ask");
    expect(r.types).toEqual(["classify", "hold", "stop-hub", "start-hub"]);
    expect(r.state.current.phase).toBe("idle");
  });
});

describe("whose hub", () => {
  const app = "/Applications/n-dx Desktop.app";
  const yes = () => true;
  it("is the app's own only when its executable or package root is inside the bundle", () => {
    expect(classifyHub({ execPath: `${app}/Contents/MacOS/ndx`, packageRoot: `${app}/Contents/Resources/ndx-runtime/1-a/web` }, app, yes)).toBe("own");
    expect(classifyHub({ execPath: null, packageRoot: `${app}/Contents/Resources/ndx-runtime/1-a/web` }, app, yes)).toBe("own");
    expect(classifyHub({ execPath: "/usr/local/bin/node", packageRoot: "/usr/local/lib/node_modules/@n-dx/web" }, app, yes)).toBe("other");
    expect(classifyHub({ execPath: `${app} copy/Contents/MacOS/ndx`, packageRoot: null }, app, yes)).toBe("other");
    expect(classifyHub({ execPath: null, packageRoot: null }, app, yes)).toBe("other");
  });

  it("is stale when it runs from the bundle but its runtime is gone", () => {
    expect(classifyHub({ execPath: `${app}/Contents/MacOS/ndx`, packageRoot: `${app}/Contents/Resources/ndx-runtime/1-a/web` }, app, () => false)).toBe("stale");
  });

  it("reads execPath and build.packageRoot from health, ignoring other shapes", () => {
    expect(parseHubIdentity({ execPath: "/x/ndx", build: { packageRoot: "/x/web" } })).toEqual({ execPath: "/x/ndx", packageRoot: "/x/web" });
    expect(parseHubIdentity({ execPath: 3, build: null })).toEqual({ execPath: null, packageRoot: null });
    expect(parseHubIdentity(null)).toEqual({ execPath: null, packageRoot: null });
  });
});
