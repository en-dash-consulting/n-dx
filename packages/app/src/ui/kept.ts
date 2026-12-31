import { useMemo, useSyncExternalStore } from "react";
import type { Following } from "./live-context.js";
import { useLive } from "./live-context.js";

/*
 * WHAT WAS TYPED AND ISN'T SAVED YET, kept for this tab so that Back, an error
 * and a reload lose none of it. It is the person's own text and stays in this
 * browser. One hub serves many projects from one origin, so the project's
 * address is in every name. What is read here is always what was last written,
 * whichever drawing of a page wrote it.
 */
const PREFIX = "ndx-app:typed:";

export interface Tab {
  get: <T>(key: string) => T | undefined;
  /** The same as it is written, which stays equal for as long as nothing changed. */
  text: (key: string) => string | undefined;
  set: (key: string, value: unknown) => void;
  drop: (key: string) => void;
  /** Every key that begins with this. */
  keys: (start: string) => string[];
  /** Whether a reload will find it. */
  stored: (key: string) => boolean;
  /** Told after every change, until the answer is called. */
  heard: (tell: () => void) => () => void;
  /** Another number after every change. */
  version: () => number;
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
function store(name: string, text: string): boolean {
  const here = storage(), write = () => {
    try {
      here?.setItem(name, text);
      return here !== undefined;
    } catch {
      return false;
    }
  };
  if (write()) return true;
  // What is there now is an older version, and after a reload it would pass for the current one.
  here?.removeItem(name);
  return write();
}

function openTab(project: string): Tab {
  const start = `${PREFIX}${project}:`, listeners = new Set<() => void>();
  /** What this browser would not store. It lasts until the page is reloaded. */
  const unstored = new Map<string, string>();
  let version = 0;
  const changed = () => {
    version += 1;
    listeners.forEach((tell) => tell());
  };
  const text = (key: string) => unstored.get(start + key) ?? storage()?.getItem(start + key) ?? undefined;
  return {
    text,
    get(key) {
      const found = text(key);
      return found === undefined ? undefined : JSON.parse(found);
    },
    set(key, value) {
      const name = start + key, now = JSON.stringify(value);
      if (store(name, now)) unstored.delete(name);
      else unstored.set(name, now);
      changed();
    },
    drop(key) {
      unstored.delete(start + key);
      storage()?.removeItem(start + key);
      // There may be room now for what there was none for.
      for (const [name, waiting] of [...unstored]) if (store(name, waiting)) unstored.delete(name);
      changed();
    },
    keys(first) {
      const names = new Set([...Object.keys(storage() ?? {}), ...unstored.keys()]);
      return [...names].filter((name) => name.startsWith(start + first)).map((name) => name.slice(start.length));
    },
    stored: (key) => !unstored.has(start + key),
    heard(tell) {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    version: () => version,
  };
}

/** One for each window, which is told apart by its way to the server. */
const tabs = new WeakMap<Following["send"], Tab>();
export function useTab(): Tab {
  const { dashboard, send } = useLive(), open = tabs.get(send);
  if (open) return open;
  const tab = openTab(dashboard);
  tabs.set(send, tab);
  return tab;
}

/** The same, for a page that shows more than one thing that is kept. It is drawn again after every change. */
export function useWholeTab(): Tab {
  const tab = useTab();
  useSyncExternalStore(tab.heard, tab.version);
  return tab;
}

/** One thing that is kept for the tab as it changes. */
export function useKept<T extends object>(key: string, start: T): readonly [T, (patch: Partial<T>) => void] {
  const tab = useTab(), text = useSyncExternalStore(tab.heard, () => tab.text(key));
  const kept = useMemo(() => (text === undefined ? undefined : JSON.parse(text) as T), [text]);
  return [kept ?? start, (patch) => tab.set(key, { ...(tab.get<T>(key) ?? start), ...patch })];
}
