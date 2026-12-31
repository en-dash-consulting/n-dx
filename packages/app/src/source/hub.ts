import { LATER, type Door } from "./live.js";

/*
 * THE OTHER PROJECTS ON THIS COMPUTER, when the page is served through the
 * hub. The hub is asked from the site's root, since these answers are about
 * all of its projects and not this one. They hold a name, a state and what
 * waits in the queue, so nothing else is ever said about another project.
 */
export const HUB_PROJECTS_PATH = "/api/hub/projects";
export const HUB_QUEUE_PATH = "/api/hub/queue";
const PATIENCE = 10_000;

export interface Neighbor {
  id: string;
  name: string;
  /** The hub's word for how its server is: healthy, starting, unreachable or stopped. */
  state: string;
  /** Builds in the hub's queue. Undefined when the queue could not be read. */
  waiting?: number;
}
export interface Hub {
  /** Every project but this one. Empty without a hub. */
  get: () => readonly Neighbor[];
  heard: (tell: () => void) => () => void;
  look: () => Promise<void>;
  start: () => void;
  stop: () => void;
}

type Loose = Record<string, unknown>;
const isRecord = (x: unknown): x is Loose => typeof x === "object" && x !== null;
const listIn = (body: unknown, key: string) => (isRecord(body) && Array.isArray(body[key]) ? body[key].filter(isRecord) : undefined);

/** The hub's projects, or undefined when the answer is not a hub's: a project's own server says `{ hub: false }`. */
function projectsIn(body: unknown): Neighbor[] | undefined {
  return listIn(body, "projects")?.flatMap(({ id, name, status }) => {
    if (typeof id !== "string") return [];
    const state = isRecord(status) && typeof status["state"] === "string" ? status["state"] : "";
    return [{ id, name: typeof name === "string" && name ? name : id, state }];
  });
}

/** This project's id in the hub's list. At the site's root the address has none, and then only a list of one can say it. */
function idOf(project: string, all: Neighbor[]): string | undefined {
  const named = /^\/p\/([^/]+)/.exec(project)?.[1];
  if (named) return decodeURIComponent(named);
  return all.length === 1 ? all[0]!.id : undefined;
}

export function followHub(door: Pick<Door, "fetch" | "project">): Hub {
  let others: readonly Neighbor[] = [], going = false, failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The read on its way. Asked for again during it, that one answers both. */
  let reading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const hidden = () => document.visibilityState === "hidden";
  const ask = (path: string) => door.fetch(path, { cache: "no-store", signal: AbortSignal.timeout(PATIENCE) });

  const queued = async () => {
    const res = await ask(HUB_QUEUE_PATH);
    return res.ok ? listIn(await res.json(), "entries") : undefined;
  };

  const read = async () => {
    const res = await ask(HUB_PROJECTS_PATH);
    // Signed out: the sign-in notice has the page. 404: there is no hub, and there won't be one at this address.
    if (res.status === 401 || res.status === 404) return stop();
    if (!res.ok) throw new Error(`The hub answered ${res.status}.`);
    const all = projectsIn(await res.json());
    if (!all) return stop();
    const me = idOf(door.project, all);
    const near = me === undefined ? [] : all.filter((p) => p.id !== me);
    // The projects are shown without what waits when only the queue could not be read.
    const entries = near.length ? await queued().catch(() => undefined) : undefined;
    const now = near.map((p) => (entries ? { ...p, waiting: entries.filter((e) => e["projectId"] === p.id).length } : p));
    failed = false;
    if (JSON.stringify(now) === JSON.stringify(others)) return;
    others = now;
    listeners.forEach((tell) => tell());
  };

  const readAndWait = async () => {
    clearTimeout(timer);
    try {
      await read();
    } catch (why) {
      // The page already says when nothing answers any more, so this is only for the console, once.
      if (!failed) console.warn("The other projects could not be read:", why);
      failed = true;
    }
    reading = undefined;
    if (going && !hidden()) timer = setTimeout(() => void look(), LATER);
  };
  const look = (): Promise<void> => {
    if (!going || hidden()) return Promise.resolve();
    return reading ??= readAndWait();
  };
  const seenAgain = () => (hidden() ? clearTimeout(timer) : void look());
  const stop = () => {
    going = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", seenAgain);
  };

  return {
    look, stop,
    get: () => others,
    heard(tell) {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    start() {
      if (going) return;
      going = true;
      document.addEventListener("visibilitychange", seenAgain);
      void look();
    },
  };
}
