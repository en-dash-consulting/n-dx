/**
 * How the disk spells a path. A name that differs in upper and lower case, or
 * in how its accents are written, opens the same file on many disks, and so
 * does one through a link: that a path opens says nothing about where it leads.
 *
 * @module hench/process/path-spelling
 */

import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fold } from "./unsaved-files.js";

/**
 * Gives the names the disk has for a path below `root`, or undefined when
 * nothing answers to it or it leads through a link. Each folder is read once,
 * so this is for one look at many files.
 */
export function readSpelling(root: string): (path: string) => Promise<string | undefined> {
  const folders = new Map<string, Promise<ReadonlySet<string>>>();
  const namesIn = (path: string): Promise<ReadonlySet<string>> => {
    let names = folders.get(path);
    if (!names) {
      const at = join(root, path);
      names = (path === "" ? Promise.resolve(true) : lstat(at).then((entry) => entry.isDirectory(), () => false))
        .then(async (isFolder) => new Set(isFolder ? await readdir(at) : []));
      folders.set(path, names);
    }
    return names;
  };
  return async (path) => {
    let spelled = "";
    for (const part of path.split("/")) {
      const names = await namesIn(spelled);
      const name = names.has(part) ? part : [...names].find((one) => fold(one) === fold(part));
      if (name === undefined) return undefined;
      spelled = spelled === "" ? name : `${spelled}/${name}`;
    }
    return spelled;
  };
}

/** Pairs of `paths` that are two names of one file on this disk, each name once. */
export async function sharedNames(root: string, paths: Iterable<string>): Promise<string[]> {
  const byFold = new Map<string, string[]>();
  for (const path of paths) byFold.set(fold(path), [...byFold.get(fold(path)) ?? [], path]);
  const shared = new Set<string>();
  for (const names of byFold.values()) {
    if (names.length < 2) continue;
    const files = new Map<string, string>();
    for (const name of names) {
      const entry = await lstat(join(root, name), { bigint: true }).catch(() => undefined);
      if (!entry || entry.isDirectory()) continue;
      const other = files.get(`${entry.dev}:${entry.ino}`);
      if (other !== undefined) shared.add(other).add(name);
      else files.set(`${entry.dev}:${entry.ino}`, name);
    }
  }
  return [...shared];
}
