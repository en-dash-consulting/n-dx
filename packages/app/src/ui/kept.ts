import { useMemo, useRef, useState } from "react";
import { useLive } from "./live-context.js";

/*
 * WHAT WAS TYPED AND ISN'T SAVED YET, kept for this tab so that Back, an error
 * and a reload lose none of it. It is the person's own text and stays in this
 * browser. One hub serves many projects from one origin, so the project's
 * address is in every name.
 */
const PREFIX = "ndx-app:typed:";
/** What this browser would not store. It lasts until the page is reloaded. */
const unstored = new Map<string, string>();

export interface Tab {
  get: <T>(key: string) => T | undefined;
  /** Whether it will still be there after a reload. */
  set: (key: string, value: unknown) => boolean;
  /** Drops everything whose key begins with this. */
  forget: (start: string) => void;
}

/** The tab's own storage, or nothing in a browser that blocks it. */
function storage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** Whether it was stored. A full storage is why it might not be. */
function stored(name: string, text: string): boolean {
  const here = storage();
  try {
    here?.setItem(name, text);
    return here !== undefined;
  } catch {
    return false;
  }
}

export function tabOf(project: string): Tab {
  const start = `${PREFIX}${project}:`;
  return {
    get(key) {
      const text = unstored.get(start + key) ?? storage()?.getItem(start + key);
      return text == null ? undefined : JSON.parse(text);
    },
    set(key, value) {
      const name = start + key, text = JSON.stringify(value), done = stored(name, text);
      if (done) unstored.delete(name);
      else unstored.set(name, text);
      return done;
    },
    forget(key) {
      const mine = (name: string) => name.startsWith(start + key), here = storage();
      for (const name of [...unstored.keys()].filter(mine)) unstored.delete(name);
      for (const name of Object.keys(here ?? {}).filter(mine)) here?.removeItem(name);
    },
  };
}

export function useTab(): Tab {
  const { dashboard } = useLive();
  return useMemo(() => tabOf(dashboard), [dashboard]);
}

/** State that is kept for the tab as it changes. The key must stay the same for as long as the component is there. */
export function useKept<T extends object>(key: string, start: T): readonly [T, (patch: Partial<T>) => void] {
  const tab = useTab(), [kept, setKept] = useState<T>(() => tab.get<T>(key) ?? start), latest = useRef(kept);
  const keep = (patch: Partial<T>) => {
    latest.current = { ...latest.current, ...patch };
    tab.set(key, latest.current);
    setKept(latest.current);
  };
  return [kept, keep];
}
