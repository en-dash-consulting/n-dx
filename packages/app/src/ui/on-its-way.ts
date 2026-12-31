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
export interface Done { act: AppActName; args: Record<string, unknown>; id?: string; reading?: Reading }
/** What was pressed: a way on by its place in the refusal, or a button by its name. */
export type Pressed = number | string;
/** `slot` tells apart the places that send acts about the same thing. */
export interface Sending { slot: string; from: Pressed; act: AppActName }
interface Standing {
  sending?: Sending | undefined;
  /** By slot. */
  refused: Record<string, { about: string; refusal: Refusal } | undefined>;
}

export interface Way {
  get: () => Standing;
  set: (standing: Standing) => void;
  heard: (tell: () => void) => () => void;
  /** What each slot would send now, as it was last drawn. */
  latest: Map<string, string>;
  /** Told of every act that was done, for as long as the page is there. */
  done: Set<(done: Done) => void>;
  /** Says that it is drawn, until the answer is called. A refusal that was read goes when nobody draws it anymore. */
  drawn: () => () => void;
}

function newWay(): Way {
  let standing: Standing = { refused: {} }, drawings = 0;
  const listeners = new Set<() => void>();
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
    drawn() {
      drawings += 1;
      return () => {
        drawings -= 1;
        if (!drawings && !standing.sending) set({ refused: {} });
      };
    },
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

/** What is on its way for an entry, whoever sent it. */
export function useSending(entry: string): Sending | undefined {
  const way = useWay(entry);
  return useSyncExternalStore(way.heard, way.get).sending;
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
