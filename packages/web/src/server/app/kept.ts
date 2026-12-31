/**
 * What was read once and is still true: one value, kept while its key and
 * every file it was read from are the same.
 *
 * The pages ask for the app's answer every two seconds on the server's only
 * thread, so an unchanged project must cost a few file stats and nothing more.
 * Each group of records keeps one of these per workspace, never a list of them.
 *
 * @module web/server/app/kept
 */

import { statSync } from "node:fs";

/** The stamp of a file in a folder that may not be looked into. */
export const CLOSED = "closed";

/**
 * What a file looked like: when its text and its permissions last changed, and
 * its size. `absent` when it is not there. The permissions count because
 * repairing them can make a file readable that was not.
 */
export function stampOf(path: string): string {
  try {
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat ? `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}` : "absent";
  } catch {
    return CLOSED;
  }
}

/** The files one read depends on, stamped before each is opened. */
export class ReadFiles {
  private readonly stamps = new Map<string, string>();
  private untracked = false;

  /**
   * Name a file before opening it. The stamp is taken here, so a file that
   * changes while it is read no longer matches and is read again next time.
   */
  watch(path: string): string {
    const stamp = stampOf(path);
    this.stamps.set(path, stamp);
    return stamp;
  }

  /** The value came from files too many to stamp: use it once and do not keep it. */
  doNotKeep(): void {
    this.untracked = true;
  }

  unchanged(): boolean {
    if (this.untracked) return false;
    for (const [path, stamp] of this.stamps) if (stampOf(path) !== stamp) return false;
    return true;
  }
}

export interface KeptValue<T> {
  value: T;
  /** Differs between two reads, so a value made from this one can be keyed by it. */
  id: number;
}

let reads = 0;

export class Kept<T> {
  private entry: (KeptValue<T> & { key: string; files: ReadFiles }) | null = null;

  /**
   * The kept value while `key` and its files are unchanged, else a new read.
   * `key` holds everything the value depends on that is not a watched file. It
   * never holds the time, or no two requests would share a value.
   */
  async get(key: string, read: (files: ReadFiles) => T | Promise<T>): Promise<KeptValue<T>> {
    if (this.entry?.key === key && this.entry.files.unchanged()) return this.entry;
    const files = new ReadFiles();
    const value = await read(files);
    this.entry = { key, files, value, id: ++reads };
    return this.entry;
  }
}
