import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AppActName, Reading } from "../contract.js";
import type { Refusal } from "../source/live.js";
import type { Following } from "./live-context.js";
import { useLive } from "./live-context.js";

/*
 * WHAT IS ON ITS WAY, AND WHAT WAS REFUSED, for one thing somebody is working
 * on. It belongs to that thing and not to one drawing of its page: somebody who
 * leaves and comes back finds it still on its way, and nothing about it is sent
 * twice at once.
 */

/** An act that was done, and what the server said of it. A way on can be another act than the one that was refused. */
export interface Done {
  act: AppActName; args: Record<string, unknown>; id?: string; reading?: Reading;
  /** What was sent is saved, and its build didn't start. Why is said on the page of the request (`waitsOn`). */
  unbuilt?: true;
}
/** What was pressed: a way on by its place in the refusal, or a button by its name. */
export type Pressed = number | string;
/** `slot` tells apart the places that send acts about the same thing. */
export interface Sending { slot: string; from: Pressed; act: AppActName }
export interface Standing {
  sending?: Sending | undefined;
  /** By slot. */
  refused: Record<string, { about: string; refusal: Refusal } | undefined>;
  /** What was done and leaves nothing else to see, and where that is said: in the place of its button. */
  told?: { slot: string; said: string } | undefined;
}

export interface Way {
  get: () => Standing;
  set: (standing: Standing) => void;
  heard: (tell: () => void) => () => void;
  /** What each slot would send now, as it was last drawn. */
  latest: Map<string, string>;
  /** Told of every act that was done, for as long as the page is there. */
  done: Set<(done: Done) => void>;
  /** Says that this slot is drawn, until the answer is called. A refusal that was read goes when nobody draws it anymore. */
  drawn: (slot: string) => () => void;
  isDrawn: (slot: string) => boolean;
}

function newWay(): Way {
  let standing: Standing = { refused: {} };
  const drawings = new Map<string, number>(), listeners = new Set<() => void>();
  const set = (next: Standing) => {
    standing = next;
    listeners.forEach((tell) => tell());
  };
  return {
    get: () => standing, set, latest: new Map(), done: new Set(),
    heard(tell) {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    drawn(slot) {
      drawings.set(slot, (drawings.get(slot) ?? 0) + 1);
      return () => {
        const left = drawings.get(slot)! - 1;
        drawings.set(slot, left);
        if (!left && standing.told?.slot === slot) set({ ...standing, told: undefined });
        if (!left && !standing.sending && standing.refused[slot]) set({ ...standing, refused: { ...standing.refused, [slot]: undefined } });
      };
    },
    isDrawn: (slot) => !!drawings.get(slot),
  };
}

/** By window, and then by the key of what it is about. */
const ways = new WeakMap<Following["send"], Map<string, Way>>();
function wayFor(send: Following["send"], entry: string): Way {
  const all = ways.get(send) ?? new Map<string, Way>(), way = all.get(entry) ?? newWay();
  ways.set(send, all.set(entry, way));
  return way;
}

/** The one of an entry, or one of the component's own. */
export function useWay(entry?: string): Way {
  const { send } = useLive(), [own] = useState(newWay);
  return entry === undefined ? own : wayFor(send, entry);
}

/**
 * The one that every save of the same words goes by, whatever was answered on the way, since each would make a request
 * of its own. It is apart from the ones of the entries, so nothing else about them waits for it.
 */
export const useSavesOf = (words?: string): Way => useWay(words === undefined ? undefined : `saves:${words}`);

/** What is on its way for an entry and what was refused, whoever sent it. */
export function useStanding(entry: string): Standing {
  const way = useWay(entry);
  return useSyncExternalStore(way.heard, way.get);
}
export const useSending = (entry: string): Sending | undefined => useStanding(entry).sending;

/**
 * The entry of everything that starts, stops or sets aside the build of a request, or settles what it did to the person's own
 * files. Each of its acts has a slot of its own name.
 */
export const building = (id: string) => `building:${id}`;

/** What was said to be done about a request is read by the time something else about it is pressed, wherever that is. */
export function pressedFor(send: Following["send"], id: string): void {
  const way = wayFor(send, building(id));
  if (way.get().told) way.set({ ...way.get(), told: undefined });
}

/** Why the build of a request that was just saved didn't start. It waits there until it was read on the request's page. */
export function waitsOn(send: Following["send"], id: string, refusal: Refusal): void {
  const way = wayFor(send, building(id));
  // Why it isn't built can be that other files aren't saved yet, which reads as if this were not.
  const why = { ...refusal, said: `What you asked for is saved, but it isn't being built yet. ${refusal.said}` };
  way.set({ ...way.get(), refused: { ...way.get().refused, "build-now": { about: JSON.stringify({ id }), refusal: why } } });
}
/** The slot of "Build it" in a list. It is not the one of the request's page, where what `waitsOn` says waits to be read. */
export const LISTED = "listed build-now";
const STARTS = ["build-now", LISTED], FILES = ["files-back", "files-fine"];
/**
 * The refusals that are no longer so once an act was done, wherever it was pressed. A build that starts or stops is an answer
 * to why it didn't start before. One that was stopped is an answer to why it couldn't be, on its page and in the corner.
 * The person's own files are settled by either of the two acts. Files that were saved are no longer why it didn't start.
 */
const OVER: Partial<Record<AppActName, string[]>> = {
  "build-now": STARTS, "carry-on": STARTS, "stop-build": [...STARTS, "stop-build", "corner stop-build"],
  "files-back": FILES, "files-fine": FILES, "save-files": [...STARTS, "save-files"],
};
export function letGoOf(send: Following["send"], id: string, act: AppActName): void {
  const slots = OVER[act];
  if (!slots) return;
  const way = wayFor(send, building(id)), { refused } = way.get(), over = slots.filter((slot) => refused[slot]);
  if (over.length) way.set({ ...way.get(), refused: { ...refused, ...Object.fromEntries(over.map((slot) => [slot, undefined])) } });
}

/** Tells the page that is open of every act that was done for an entry, also of one that was sent before it opened. */
export function useWhenDone(entry: string, tell: (done: Done) => void): void {
  const way = useWay(entry), latest = useRef(tell);
  useEffect(() => { latest.current = tell; });
  useEffect(() => {
    const told = (done: Done) => latest.current(done);
    way.done.add(told);
    return () => void way.done.delete(told);
  }, [way]);
}
