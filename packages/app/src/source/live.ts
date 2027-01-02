import { APP_ACT_PATH, APP_CONTRACT, APP_STATE_PATH } from "../contract.js";
import type { ActReply, AppActName, AppActs, AppState, TryIt, WayOn } from "../contract.js";
import type { AppStore } from "../domain/app.js";
import { dayHere } from "../domain/day.js";
import type { Records, Said } from "./store.js";

/*
 * KEEPS THE STORE IN STEP WITH THE PROJECT, AND SENDS WHAT IS PRESSED.
 *
 * It reads the project's answer over and over while somebody can see the page
 * and never while nobody can. An act goes to the server and changes nothing
 * here: what it did arrives with the next answer.
 */

/** How long after one read the next one starts, in milliseconds. */
export const SOON = 2_000;
export const LATER = 15_000;
/**
 * How many more reads are soon ones after an answer in which something moved, and after the first one. What came of a build
 * is asked about in the background by the server, and is in the answer after the one that says that it ended.
 */
const SETTLING = 3;
/** A read that takes longer than this is one the server will not answer. */
const PATIENCE = 30_000;
/** The same for an act, which can wait on a model call or a merge. */
const ACT_PATIENCE = 180_000;

/** How it stands with the server. "outdated": it answers in a way this page can't read, and reloading did not help. */
export type Link = "opening" | "following" | "lost" | "outdated";
export interface Seen {
  link: Link;
  /** Undefined until the first answer. After that, the last answer there was. */
  said?: Said;
}

/** What the live source needs of the page it is in. */
export interface Door {
  fetch: typeof fetch;
  /** The project's own address, with no slash at its end: "", "/p/<id>" or "/p/<id>/w/<key>". */
  project: string;
  /** Whether the sign-in notice has taken the page over, so there is nothing left to keep in step. */
  signedOut: () => boolean;
  /** Reloads the page to get one that can read this contract. False when that was tried already. */
  reloadFor: (contract: number) => boolean;
}

/** What came of an act. When no reply came, nobody knows whether it was done until the next read shows it. */
export type Refusal = Extract<ActReply, { ok: false }> & { unanswered?: true };
export type Outcome = Extract<ActReply, { ok: true }> | Refusal;

/** What an address that is not in the contract answered. `body` is undefined when it is not JSON. */
export interface Reply { status: number; body: unknown }

export interface Live {
  store: AppStore;
  get: () => Seen;
  /** Told after every change to what `get` answers, until the answer is called. */
  heard: (tell: () => void) => () => void;
  /** Reads the answer now, unless nobody can see the page. */
  look: () => Promise<void>;
  /** Sends one act. A refusal is an answer, so this never throws. One that changed the records answers once the page shows it. */
  send: <Name extends AppActName>(name: Name, args: AppActs[Name]) => Promise<Outcome>;
  /** Reads an address of the project's server that is not in the contract, or posts to it. Undefined when no answer came. */
  call: (path: string, body?: object) => Promise<Reply | undefined>;
  start: () => void;
  stop: () => void;
}

const hidden = () => document.visibilityState === "hidden";

/** Reads a reply that came from the server, or throws when it is not one. */
function replyIn(body: unknown): ActReply {
  const reply = body as ActReply | null;
  if (reply?.ok === true) return reply;
  if (reply?.ok === false && typeof reply.said === "string") return { ...reply, ways: Array.isArray(reply.ways) ? reply.ways : [] };
  throw new Error("The answer to an act was not a reply.");
}

/** What is said when no reply came. Saving can have worked all the same, and a second time would ask for the same thing twice. */
function unansweredTo(again: Extract<WayOn, { act: AppActName }>): Refusal {
  const none = { ok: false, unanswered: true } as const;
  if (again.act !== "save") return { ...none, said: "Your project didn't answer, so this may not have been done.", ways: [again] };
  return {
    ...none, said: "Your project didn't answer, so this may be saved already. Look at pending work before you try again.",
    ways: [{ label: "See pending work", open: "/pending" }, again],
  };
}

export function follow({ store, take }: Records, door: Door): Live {
  let seen: Seen = { link: "opening" };
  let tag: string | undefined, moving = false, going = false;
  /** Reads that still come soon. Undefined until the first answer. */
  let soon: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The read on its way, and the one asked for since it left. */
  let reading: Promise<void> | undefined, next: Promise<void> | undefined;
  const listeners = new Set<() => void>(), sending = new Map<string, Promise<Outcome>>();
  /** Told once a read that left after their act was done has been answered. */
  const owed = new Set<() => void>();
  const settle = (due: (() => void)[]) => due.forEach((tell) => {
    owed.delete(tell);
    tell();
  });

  const show = (link: Link, said = seen.said) => {
    if (link === seen.link && said === seen.said) return;
    seen = { link, ...(said ? { said } : {}) };
    listeners.forEach((tell) => tell());
  };

  /** Nothing changed, but a day may have passed here, and the pages count days from the server's clock. */
  const unchanged = (date: string | null) => {
    const { said } = seen, now = date ? new Date(date).toISOString() : undefined;
    show("following", said && now && dayHere(now) !== dayHere(said.now) ? { ...said, now, heardAt: Date.now() } : said);
  };

  const put = (answer: AppState, etag: string | null) => {
    if (typeof answer?.contract !== "number") throw new Error("The answer names no contract.");
    if (answer.contract !== APP_CONTRACT) return door.reloadFor(answer.contract) ? stop() : show("outdated");
    take(answer);
    tag = etag ?? undefined;
    // Something somebody waits for: a build, or the project's own app on its way up.
    moving = answer.nodes.some((n) => (n.kind === "request" && n["stage"] === "building")
      || (n.kind === "project" && (n["tryIt"] as TryIt | undefined)?.state === "starting"));
    show("following", { now: answer.now, gaps: answer.gaps, can: answer.can, more: answer.more, heardAt: Date.now() });
  };

  const read = async () => {
    const due = [...owed];
    try {
      const res = await door.fetch(`${door.project}${APP_STATE_PATH}`, {
        cache: "no-store", headers: tag ? { "If-None-Match": tag } : {}, signal: AbortSignal.timeout(PATIENCE),
      });
      if (res.status === 401 && door.signedOut()) return stop();
      if (res.status === 304) unchanged(res.headers.get("Date"));
      else if (!res.ok) throw new Error(`The project's server answered ${res.status}.`);
      else put(await res.json() as AppState, res.headers.get("ETag"));
      if (seen.link === "following") settle(due);
      soon = moving || soon === undefined ? SETTLING : Math.max(0, soon - 1);
    } catch (why) {
      // A server that is gone is asked as often as what was last seen asks for.
      if (!moving) soon &&= soon - 1;
      // Said on the page for as long as it lasts, and on the console once.
      if (seen.link !== "lost") console.warn("The project could not be read:", why);
      show("lost");
    }
  };

  const wait = () => {
    clearTimeout(timer);
    if (going && !hidden()) timer = setTimeout(() => void look(), soon ? SOON : LATER);
  };

  /** One read at a time. Asked for during one, it reads again after it, because that one may have left too early to know. */
  const look = (): Promise<void> => {
    if (!going || hidden()) return Promise.resolve();
    if (reading) {
      return next ??= reading.then(() => {
        next = undefined;
        return look();
      });
    }
    clearTimeout(timer);
    reading = read().then(() => {
      reading = undefined;
      wait();
    });
    return reading;
  };

  const post = async <Name extends AppActName>(name: Name, args: AppActs[Name]): Promise<Outcome> => {
    let reply: Outcome;
    try {
      const res = await door.fetch(`${door.project}${APP_ACT_PATH}${name}`, {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args),
        signal: AbortSignal.timeout(ACT_PATIENCE),
      });
      if (res.status === 401 && door.signedOut()) stop();
      reply = replyIn(await res.json());
    } catch (why) {
      console.warn(`"${name}" got no answer:`, why);
      reply = unansweredTo({ label: "Try again", act: name, args: args as Record<string, unknown> });
    }
    // The button stays on its way until the page shows what it did, so it never offers the same thing again.
    // A read that fails shows nothing, so it waits for one that is answered. Reading what was typed changes no record.
    // A refusal with an `id` saved what was sent, so the page has to know that request before it can say why it isn't built.
    const wrote = reply.ok ? name !== "read" : reply.id !== undefined;
    const shown = wrote && going ? new Promise<void>((resolve) => void owed.add(resolve)) : undefined;
    void look();
    await shown;
    return reply;
  };

  const call = async (path: string, body?: object): Promise<Reply | undefined> => {
    try {
      const res = await door.fetch(`${door.project}${path}`, {
        cache: "no-store", signal: AbortSignal.timeout(body ? ACT_PATIENCE : PATIENCE),
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      if (res.status === 401 && door.signedOut()) stop();
      return { status: res.status, body: await res.json().catch(() => undefined) };
    } catch (why) {
      console.warn(`${path} got no answer:`, why);
      return undefined;
    }
  };

  const seenAgain = () => (hidden() ? clearTimeout(timer) : void look());
  const stop = () => {
    going = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", seenAgain);
    settle([...owed]);
  };

  return {
    store, look, stop, call,
    get: () => seen,
    heard(tell) {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    send(name, args) {
      // The same act twice at once is one act, whichever buttons were pressed.
      const key = JSON.stringify([name, args]), already = sending.get(key);
      if (already) return already;
      const reply = post(name, args).finally(() => sending.delete(key));
      sending.set(key, reply);
      return reply;
    },
    start() {
      if (going) return;
      going = true;
      document.addEventListener("visibilitychange", seenAgain);
      void look();
    },
  };
}
