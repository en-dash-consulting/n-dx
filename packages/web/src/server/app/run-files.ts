/**
 * One workspace's run records and event streams, each read once and again
 * only when its stamp changes. A read that failed is never kept as the answer:
 * it is tried again at the next poll. What was read before a record failed or
 * was damaged stays, and the record is counted for as long as that lasts.
 *
 * @module web/server/app/run-files
 */

import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isRecord } from "../../shared/index.js";
import { readEventsAfter, resolveRunEventsFile } from "../run-tail.js";
import { CLOSED, stampOf } from "./kept.js";
import { hasDamagedReview, runFactsOf, type RunFacts } from "./run-facts.js";
import { readLog, type RunLog } from "./run-log.js";

interface RunFile {
  /** Null when reading it failed, so that no stamp matches it. */
  stamp: string | null;
  /** Null for a file that is not a run record this answer can use. */
  facts: Omit<RunFacts, "log"> | null;
  /** It, or a part of it, could not be read as it is now. `facts` can still hold what was read before. */
  broken: boolean;
  /** What names its event stream: `resolveRunEventsFile` decides whether that may be read. */
  named: { id?: unknown; eventsPath?: unknown };
  /** Absent until its stream was looked for. */
  stream?: { stamp: string | null; ended: boolean; log: RunLog };
}

const NO_LOG: RunLog = { stages: new Set(), lines: [] };

/** Records read together. Reading happens off the server's thread; only parsing holds it. */
const READ_AT_ONCE = 8;
/** How long to read streams before letting the server answer something else. */
const HOLD_MS = 20;

/** Every run recorded in a folder. */
export interface RunsRead {
  runs: RunFacts[];
  /** How many records could not be read. */
  broken: number | "all";
  /** How many builds that show their log have one that could not be read. */
  silent: number;
  /** Differs whenever anything had to be read again. */
  id: number;
}

export class RunFiles {
  private readonly files = new Map<string, RunFile>();
  /** The files whose run is the newest of its task: only those show what they did. */
  private newest: string[] = [];
  private reading: Promise<unknown> = Promise.resolve();
  private id = 0;
  /** The folder is there but could not be listed. What was read before stays. */
  private unlisted = false;

  read(runsDir: string, projectDir: string): Promise<RunsRead> {
    // One at a time: a reader that started earlier may have missed the newest write.
    const mine = this.reading.then(async (): Promise<RunsRead> => {
      await this.refreshRecords(runsDir);
      await this.refreshStreams(runsDir, projectDir);
      const files = [...this.files.values()];
      return {
        runs: files.flatMap((f) => (f.facts ? [{ ...f.facts, log: f.stream?.log ?? NO_LOG }] : [])),
        broken: this.unlisted ? "all" : files.filter((f) => f.broken).length,
        silent: this.newest.filter((name) => this.files.get(name)?.stream?.stamp === null).length,
        id: this.id,
      };
    });
    this.reading = mine.catch(() => undefined);
    return mine;
  }

  private async refreshRecords(runsDir: string): Promise<void> {
    const before = this.id;
    const listed = recordNames(runsDir);
    this.unlisted = listed === null;
    if (!listed) return;
    const names = new Set(listed);
    for (const name of this.files.keys()) {
      if (!names.has(name)) {
        this.files.delete(name);
        this.id++;
      }
    }
    // Each stamp is taken before its file is opened.
    const changed = [...names].map((name) => ({ name, stamp: stampOf(join(runsDir, name)) }))
      .filter(({ name, stamp }) => this.files.get(name)?.stamp !== stamp);
    for (let at = 0; at < changed.length; at += READ_AT_ONCE) {
      const batch = changed.slice(at, at + READ_AT_ONCE);
      const texts = await Promise.all(batch.map(({ name }) => textOf(join(runsDir, name))));
      batch.forEach(({ name, stamp }, i) => {
        const text = texts[i]!;
        if (text === null) this.keepUnread(name);
        else this.keepRecord(name, stamp, parseRecord(text));
      });
    }
    if (this.id !== before) this.newest = newestOfEachTask(this.files);
  }

  /** Pauses now and then once there is much to read, so the server can answer something else. */
  private async refreshStreams(runsDir: string, projectDir: string): Promise<void> {
    let since = performance.now();
    for (const name of this.newest) {
      if (!this.refreshStream(runsDir, name, projectDir)) continue;
      this.id++;
      if (performance.now() - since > HOLD_MS) {
        await new Promise((resolve) => setImmediate(resolve));
        since = performance.now();
      }
    }
  }

  private keepUnread(name: string): void {
    const known = this.files.get(name);
    if (known?.stamp === null) return;
    this.id++;
    this.files.set(name, { facts: null, named: {}, ...known, stamp: null, broken: true });
  }

  private keepRecord(name: string, stamp: string, record: Record<string, unknown> | null): void {
    this.id++;
    const known = this.files.get(name);
    const facts = record && decoded(runFactsOf(record));
    if (!record || (!facts && known?.facts)) {
      // What was read before stays. A file mended or written to its end is a new stamp.
      this.files.set(name, { facts: null, named: {}, ...known, stamp, broken: true });
      return;
    }
    const { id, eventsPath } = record;
    const named = { id, ...(eventsPath === undefined ? {} : { eventsPath }) };
    // A record written again may be a run that went on, so its stream is looked at again too.
    const stream = known?.stream && { ...known.stream, ended: false };
    this.files.set(name, { stamp, facts, broken: hasDamagedReview(record), named: decoded(named), stream });
  }

  /** True when what is known of the stream changed. Nothing follows the event that ends a run, so an ended one is not looked at again. */
  private refreshStream(runsDir: string, name: string, projectDir: string): boolean {
    const file = this.files.get(name)!;
    if (file.stream?.ended) return false;
    const stamp = stampOf(eventsPathOf(runsDir, name, file.named));
    if (file.stream?.stamp === stamp) return false;
    const events = stamp === CLOSED ? null : eventsOf(file.named, runsDir, projectDir);
    if (!events) {
      if (file.stream?.stamp === null) return false;
      file.stream = { stamp: null, ended: false, log: file.stream?.log ?? NO_LOG };
      return true;
    }
    file.stream = {
      stamp,
      ended: events.at(-1)?.kind === "run_finished",
      log: events.length > 0 ? readLog(events, file.facts!.worktreeRoot ?? projectDir) : NO_LOG,
    };
    return true;
  }
}

/** None when there is no stream, or it is not one this project may read. Null when it could not be read. */
function eventsOf(run: RunFile["named"], runsDir: string, projectDir: string): Array<Record<string, unknown>> | null {
  try {
    const found = resolveRunEventsFile({ run, runsDir, worktreeRoot: projectDir }, [projectDir]);
    return found.kind === "file" ? readEventsAfter(found.path, 0, Infinity).events : [];
  } catch {
    return null;
  }
}

function newestOfEachTask(files: ReadonlyMap<string, RunFile>): string[] {
  const newest = new Map<string, { name: string; startedAt: string }>();
  for (const [name, { facts }] of files) {
    if (!facts) continue;
    const startedAt = facts.startedAt ?? "";
    const known = newest.get(facts.taskId);
    if (!known || startedAt > known.startedAt) newest.set(facts.taskId, { name, startedAt });
  }
  return [...newest.values()].map((n) => n.name);
}

/** Where the stream should be, to see it change. Only a stat is made of a path the record names. */
function eventsPathOf(runsDir: string, name: string, { eventsPath }: RunFile["named"]): string {
  return typeof eventsPath === "string" && isAbsolute(eventsPath) ? eventsPath : join(runsDir, name.replace(/\.json$/, ".events.jsonl"));
}

/** Hench writes a run's record as `<run id>.json`. No folder is no runs; null is a folder that could not be listed. */
function recordNames(runsDir: string): string[] | null {
  try {
    return readdirSync(runsDir).filter((name) => name.endsWith(".json") && !name.startsWith("."));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? [] : null;
  }
}

/**
 * The file as one character a byte, for {@link decoded} to finish. Null when it
 * could not be read. One deleted since it was listed is dropped by the next reading.
 *
 * Most of a record is the assistant's tool calls, which nothing here keeps.
 * JSON's own characters are the same in both encodings, so decoding only what
 * is kept takes a third off reading a long history for the first time.
 */
async function textOf(path: string): Promise<string | null> {
  try {
    return (await readFile(path)).toString("latin1");
  } catch {
    return null;
  }
}

/** `value` with every string in it read as UTF-8. */
function decoded<T>(value: T): T {
  if (typeof value === "string") return (/[\x80-\xff]/.test(value) ? Buffer.from(value, "latin1").toString("utf-8") : value) as T;
  if (Array.isArray(value)) return value.map(decoded) as T;
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decoded(v)])) as T;
  return value;
}

/** Null for one that is half written or damaged. The caller counts it. */
function parseRecord(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}
