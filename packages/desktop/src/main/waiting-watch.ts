/**
 * Follows what waits for the person in every project, while the new look is
 * on: reads each healthy project's own answer at the monitor's hidden pace and
 * hands on what changed (src/shared/waiting.ts decides) and the number waiting.
 *
 * GETs through {@link HubClient} only; the token never leaves it, and a
 * project whose server is not healthy is not asked, so none is started for
 * this. One round is in flight at a time, and a failing project is asked less
 * often, as the monitor does. Nothing is written to disk: after a restart
 * everything is "already waiting" again and nothing is raised twice.
 */

import { sameSelection, type Selection } from "../shared/addresses.js";
import type { HubProject } from "../shared/sidebar-model.js";
import { parseAppAnswer, takeAnswer, type Known, type Notice } from "../shared/waiting.js";
import type { HubResponse } from "./hub-client.js";
import { HIDDEN_POLL_MS, REQUEST_TIMEOUT_MS, retryDelay } from "./monitor.js";

/** The one read it makes; `HubClient` in the app, a fake in tests. */
export interface WaitingSource {
  appState(selection: Selection, etag: string | null, timeoutMs: number): Promise<HubResponse>;
}

export interface WaitingOptions {
  /** Something came up in the copy of a project at `at`. */
  onNotice: (at: Selection, notice: Notice) => void;
  /** How many things wait, over all projects. Told when it changes. */
  onCount: (count: number) => void;
  now?: () => number;
}

interface Followed {
  /** The project's own folder, or the copy the window shows. */
  at: Selection;
  etag: string | null;
  known: Known | null;
  failures: number;
  /** No request before this time. */
  nextAt: number;
  /** Its server has no new pages (404): left alone until that server was away or the hub is another. */
  without: boolean;
  /** The AIs that were signed out while it was read, and when that was, until any project tells that one was signed in again. */
  signedOut: Map<string, number>;
}

/** How long a sign-out counts as the same one: another project may only now meet it. */
const SAME_SIGN_OUT_MS = 60 * 60_000;

const fresh = (at: Selection): Followed => ({ at, etag: null, known: null, failures: 0, nextAt: 0, without: false, signedOut: new Map() });

export class WaitingWatch {
  readonly #opts: WaitingOptions;
  readonly #now: () => number;
  #source: WaitingSource | null = null;
  #healthy: ReadonlySet<string> = new Set();
  #followed = new Map<string, Followed>();
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<void> | null = null;
  /** Something new is followed since the round in flight began: another round comes right after it. */
  #again = false;
  #count = 0;

  constructor(opts: WaitingOptions) {
    this.#opts = opts;
    this.#now = opts.now ?? Date.now;
  }

  /**
   * What to follow from now on. Cheap to call again with the same.
   *
   * @param source the hub to read, or null while disconnected: reading pauses and what is known is kept.
   * @param shown what the window shows; its project is followed in that copy, every other in its own folder.
   */
  follow(source: WaitingSource | null, projects: readonly HubProject[], shown: Selection | null): void {
    let readNow = source !== null && source !== this.#source;
    if (readNow) for (const one of this.#followed.values()) Object.assign(one, { failures: 0, nextAt: 0, without: false });
    this.#source = source;
    this.#healthy = new Set(projects.filter((p) => p.state === "healthy").map((p) => p.id));

    const followed = new Map<string, Followed>();
    for (const { id } of projects) {
      const at: Selection = { projectId: id, worktreeKey: shown?.projectId === id ? shown.worktreeKey : null };
      const before = this.#followed.get(id);
      const kept = before && sameSelection(before.at, at) ? before : fresh(at);
      if (kept !== before) readNow = true;
      // Its server may come back as a newer one.
      if (!this.#healthy.has(id)) kept.without = false;
      followed.set(id, kept);
    }
    this.#followed = followed;
    this.#tell();
    if (!source) this.#clearTimer();
    else if (readNow) {
      this.#again = this.#inFlight !== null;
      void this.poll();
    }
  }

  /** The new look went off, or the app is closing: forget everything. Turned on again, it starts anew. */
  stop(): void {
    this.#clearTimer();
    this.#source = null;
    this.#followed = new Map();
    this.#tell();
  }

  /** One round over every project that is due, or the one in flight. */
  poll(): Promise<void> {
    if (this.#inFlight) return this.#inFlight;
    this.#clearTimer();
    this.#inFlight = this.#round().finally(() => {
      this.#inFlight = null;
      const again = this.#again && this.#source !== null;
      this.#again = false;
      if (again) void this.poll();
      else this.#schedule();
    });
    return this.#inFlight;
  }

  async #round(): Promise<void> {
    const source = this.#source;
    if (!source) return;
    const due = [...this.#followed.values()].filter((one) => this.#healthy.has(one.at.projectId) && !one.without && this.#now() >= one.nextAt);
    await Promise.all(due.map((one) => this.#read(source, one)));
  }

  async #read(source: WaitingSource, one: Followed): Promise<void> {
    const response = await source.appState(one.at, one.etag, REQUEST_TIMEOUT_MS);
    // Another hub, another copy, or the look went off while it was asked: this answers for what is no longer followed.
    if (source !== this.#source || this.#followed.get(one.at.projectId) !== one) return;
    if (response.status === 304 && one.known) {
      one.failures = 0;
      return;
    }
    if (response.status === 404) {
      Object.assign(one, fresh(one.at), { without: true });
      this.#tell();
      return;
    }
    const answer = response.status === 200 ? parseAppAnswer(response.body) : null;
    if (!answer) {
      // What was known of it stays, so what happens meanwhile is told once it answers again.
      one.failures += 1;
      one.nextAt = this.#now() + retryDelay(one.failures);
      return;
    }
    const { known, notices } = takeAnswer(one.known, answer);
    // Every project says it of the same AI on this computer: the first one to say so is enough.
    const news = notices.filter((notice) => notice.kind !== "signed-out" || !this.#saysSignedOut(one, notice.about));
    this.#noteSignIns(one, known);
    Object.assign(one, { known, etag: response.etag ?? null, failures: 0, nextAt: 0 });
    this.#tell();
    for (const notice of news) this.#opts.onNotice(one.at, notice);
  }

  /**
   * Another project said so already, and nobody signed in since as far as
   * anybody told. A project that builds nothing never tells of a sign-in, so
   * what it said counts for a while only.
   */
  #saysSignedOut(except: Followed, ai: string): boolean {
    return [...this.#followed.values()].some((one) => {
      const at = one.signedOut.get(ai);
      return one !== except && at !== undefined && this.#now() - at < SAME_SIGN_OUT_MS;
    });
  }

  /**
   * A project tells of an AI what its own builds met, so one that builds
   * nothing goes on saying what it said. Only a change is news: signed out
   * before and not now means that somebody signed in, for every project.
   */
  #noteSignIns(one: Followed, known: Known): void {
    for (const [ai, state] of known.last?.ais ?? []) {
      const was = one.known?.last?.ais.get(ai);
      if (state === was) continue;
      if (state === "signed out") {
        // One that was so at the first look has been for nobody knows how long.
        if (was !== undefined) one.signedOut.set(ai, this.#now());
      } else if (was === "signed out") for (const other of this.#followed.values()) other.signedOut.delete(ai);
    }
  }

  #tell(): void {
    const count = [...this.#followed.values()].reduce((sum, one) => sum + (one.known?.needs.length ?? 0), 0);
    if (count === this.#count) return;
    this.#count = count;
    this.#opts.onCount(count);
  }

  #schedule(): void {
    this.#clearTimer();
    if (!this.#source) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.poll();
    }, HIDDEN_POLL_MS);
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
