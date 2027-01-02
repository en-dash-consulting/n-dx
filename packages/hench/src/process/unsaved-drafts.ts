/**
 * What the person's unsaved files hold when a `--keep-unsaved` run starts, as
 * the git objects a commit could have of it: to know a copy under any name.
 *
 * @module hench/process/unsaved-drafts
 */

import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { getCurrentHead } from "./exec.js";
import { objectOfText, objectsOfFile, readContent } from "./ignored-contents.js";
import { readKnownTree } from "./known-tree.js";
import { entryObjects } from "./unsaved-copy.js";
import { readCommitEntries, readList, type RecordedEntry } from "./unsaved-files.js";
import { isTelling, objectsByPath, readObjectFormat, SHORT } from "./unsaved-history.js";

export interface Drafts {
  /** The person's file each object holds the content of. */
  held: ReadonlyMap<string, string>;
  /**
   * Objects of {@link held} that are the same content with other line ends than
   * git would commit under the file's own name, each with all objects of its
   * file: an older commit can have one of them already.
   */
  forms: ReadonlyMap<string, readonly string[]>;
}

/**
 * What these files would be if they were committed: as they are in the folder,
 * and as they are staged. Git can treat the line ends of a copy's name another
 * way, so a file's own bytes and the form with plain line ends are among them.
 * What HEAD holds already is left out.
 */
export async function readDrafts(projectDir: string, files: readonly RecordedEntry[]): Promise<Drafts> {
  const held = new Map<string, string>();
  const forms = new Map<string, readonly string[]>();
  if (files.length === 0) return { held, forms };
  const { root } = await readKnownTree(projectDir);
  const format = await readObjectFormat(root);
  const committed = new Set([...(await readCommitEntries(root, getCurrentHead(root))).values()].map((entry) => entry.split(" ")[1]!));
  const add = (object: string, path: string): void => { if (!committed.has(object)) held.set(object, path); };

  const staged = new Map(files.filter((file) => file.staged)
    .flatMap(({ path, index }) => entryObjects(index).map((object) => [object, path] as const)));
  if (staged.size > 0) {
    const [sizes = ""] = await readList(
      root, ["cat-file", "--batch-check=%(objectname) %(objectsize)"], undefined, [...staged.keys()].map((id) => `${id}\n`).join(""),
    );
    for (const [object, size] of sizes.split("\n").map((line) => line.split(" "))) {
      if (Number(size) > SHORT) add(object!, staged.get(object!)!);
    }
  }

  const paths: string[] = [];
  for (const { path, ignored } of files) {
    // What git ignores is on a list of its own.
    if (ignored) continue;
    const absPath = join(root, path);
    const entry = await lstat(absPath).catch(() => undefined);
    if (entry?.isSymbolicLink()) {
      const text = await objectOfText(absPath, format);
      if (text) add(text, path);
    } else if (entry?.isFile()) {
      const content = await readContent(absPath);
      if (typeof content === "string" || isTelling(content)) paths.push(path);
    }
  }
  const asCommitted = await objectsByPath(root, paths, format);
  for (const path of paths) for (const object of asCommitted.get(path) ?? []) add(object, path);
  for (const path of paths) {
    const all = [...new Set([...asCommitted.get(path) ?? [], ...await objectsOfFile(join(root, path), format) ?? []])];
    // With other line ends the project has it, so it is no secret.
    if (all.some((object) => committed.has(object))) continue;
    for (const object of all.filter((one) => !held.has(one))) {
      held.set(object, path);
      forms.set(object, all);
    }
  }
  return { held, forms };
}
