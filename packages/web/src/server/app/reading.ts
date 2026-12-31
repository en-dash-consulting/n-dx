/**
 * Something slow to read, read in the background and kept.
 *
 * The time limit is for the poll, not for the reading: a poll waits for a
 * reading it started, and no longer than that. The reading goes on, a later
 * poll has what came of it, and none starts while one is going. What was read
 * last stays when a later reading is slow, and when it fails: then `missing`
 * says so until one succeeds.
 *
 * @module web/server/app/reading
 */

import { errorMessage } from "../response-utils.js";
import { ReadFiles } from "./kept.js";

/** How long to leave something alone after reading it failed, unless a file it opened changes. */
const RETRY_MS = 30_000;

export interface ReadingRules {
  /** The longest a poll waits. */
  limitMs: number;
  /** Changed files are not read again sooner than this. */
  restMs?: number;
  /** For what no file tells of: how old a reading may get. */
  staleMs?: number;
  /** When a change is seen before all of it has happened: how soon to read once more after one. */
  soonMs?: number;
}

/** Why there is nothing to show yet, or `failed` beside what was read before the last reading failed. Null once it was read. */
export type Missing = "not yet" | "failed" | null;

export interface ReadSoFar<T> {
  value: T | null;
  missing: Missing;
  /** Differs whenever `value` or `missing` may, so what is made from them can be keyed by it. */
  id: string;
}

/** Why something is read: it may be another now, or it only got old. */
type Due = "changed" | "old";

export class Reading<T> {
  private kept: { value: T; id: number } | null = null;
  private last: { key: string; at: number; files: ReadFiles; failed: boolean; due: Due } | null = null;
  private going: Promise<void> | null = null;
  private count = 0;

  /** `what` names it in the server's log. */
  constructor(private readonly what: string, private readonly rules: ReadingRules) {}

  /**
   * What is known, reading it first when that is due. `key` holds what the
   * reading depends on that is neither a watched file nor the time.
   */
  async get(key: string, now: number, read: (files: ReadFiles) => T | Promise<T>): Promise<ReadSoFar<T>> {
    const due = this.going ? null : this.due(key, now);
    if (due) {
      // Cleared in a later step: a read that throws at once would otherwise end before it is set.
      const going = this.start(due, key, now, read).then(() => {
        this.going = null;
      });
      this.going = going;
      // One that only got old is still the answer meanwhile.
      if (due === "changed" || !this.kept) await within(going, this.rules.limitMs);
    }
    const missing = this.last?.failed ? "failed" : this.kept ? null : "not yet";
    return { value: this.kept?.value ?? null, missing, id: `${this.kept?.id}:${missing}` };
  }

  /** The reading under way has ended. @internal for tests */
  async settled(): Promise<void> {
    await this.going;
  }

  private due(key: string, now: number): Due | null {
    const { last } = this;
    if (last?.key !== key) return "changed";
    // A clock that was set back counts as time gone by.
    const age = Math.abs(now - last.at);
    if (age >= (this.rules.restMs ?? 0) && !last.files.unchanged()) return "changed";
    if (last.failed) return age >= RETRY_MS ? "old" : null;
    const most = (last.due === "changed" ? this.rules.soonMs : undefined) ?? this.rules.staleMs;
    return most !== undefined && age >= most ? "old" : null;
  }

  private async start(due: Due, key: string, at: number, read: (files: ReadFiles) => T | Promise<T>): Promise<void> {
    const files = new ReadFiles();
    let failed = false;
    try {
      const value = await read(files);
      this.kept = { value, id: ++this.count };
    } catch (err) {
      failed = true;
      // Said once, not at every retry.
      if (!this.last?.failed) console.warn(`[app-state] ${this.what} could not be read: ${errorMessage(err)}`);
    }
    this.last = { key, at, files, failed, due };
  }
}

async function within(work: Promise<void>, limitMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs);
  });
  await Promise.race([work, limit]);
  clearTimeout(timer);
}
