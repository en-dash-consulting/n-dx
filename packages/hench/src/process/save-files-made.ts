/**
 * The commit of `hench unsaved save`: what it is called, whether it is there,
 * and the person's index after it.
 *
 * @module hench/process/save-files-made
 */

import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { getCurrentHead } from "./exec.js";
import { execGitMutation } from "./git-mutation.js";
import { entriesIn, type Entries } from "./save-files-look.js";
import { reasonOf } from "./save-point-refusal.js";
import { readCommitEntries, readList } from "./unsaved-files.js";

const GIT_TIMEOUT = 120_000;
/** How long something else may use the index: this many looks, with this between them. */
const INDEX_TRIES = 25;
const INDEX_WAIT_MS = 200;
/** The longest line that the usual checks of a commit's words let through, and the longest first one that the stricter ones do. */
const LONGEST_LINE = 100, LONGEST_FIRST = 72;

/** Whether another program still has the index after a while, by its lock file. */
export async function isIndexLocked(lock: string): Promise<boolean> {
  for (let tries = 1; existsSync(lock); tries++) {
    if (tries === INDEX_TRIES) return true;
    await delay(INDEX_WAIT_MS);
  }
  return false;
}

/** A line of the list. Of a name that is too long the end is kept. */
function listLine(name: string): string {
  const line = `- ${name}`;
  if (line.length <= LONGEST_LINE) return line;
  // Not cut inside a sign that takes two.
  return `- …${name.slice(line.length - LONGEST_LINE + 1).replace(/^[\uDC00-\uDFFF]/, "")}`;
}

/** The files' names, in the form most checks ask for. A control character, as a line break, is a space there. */
export function messageFor(paths: readonly string[]): string {
  const names = paths.map((path) => path.replace(/\p{Cc}/gu, " ")), first = `chore: save ${names[0]}`;
  if (names.length === 1 && first.length <= LONGEST_FIRST) return `${first}\n`;
  const list = names.map((name) => `${listLine(name)}\n`).join("");
  return `chore: save ${names.length} ${names.length === 1 ? "file" : "files"}\n\n${list}`;
}

/**
 * The commit right on top of `head` on HEAD's line of first parents, when it
 * has every one of `paths` as it was handed over. Somebody may have committed
 * more on top of it meanwhile.
 */
export async function commitMadeOn(
  root: string, head: string | undefined, paths: readonly string[], handed: Entries,
): Promise<string | undefined> {
  const now = getCurrentHead(root);
  if (!now || now === head) return undefined;
  const [lines = ""] = await readList(root, ["rev-list", "--first-parent", "--parents", now, ...(head ? [`^${head}`] : [])]);
  const [id, parent] = lines.trim().split("\n").at(-1)!.split(" ");
  if (!id || parent !== head) return undefined;
  const entries = await readCommitEntries(root, id);
  return paths.every((path) => entries.get(path) === handed.get(path)) ? id : undefined;
}

interface Saved {
  root: string;
  paths: readonly string[];
  handed: Entries;
  /** What the person's own index held when the save began. */
  index: Entries;
  noHooks: string;
}

/**
 * Write what was saved to the person's index, which would undo it with their
 * next commit otherwise. An entry they changed since is theirs, and so is one
 * whose file the newest commit has otherwise by now. Once it is written there
 * is nothing left to do.
 */
export async function noteSaved({ root, paths, handed, index, noHooks }: Saved): Promise<void> {
  for (let tries = 1; ; tries++) {
    const now = await entriesIn(root), committed = await readCommitEntries(root, getCurrentHead(root));
    const old = paths.filter((path) => (
      now.get(path) !== handed.get(path) && now.get(path) === index.get(path) && committed.get(path) === handed.get(path)));
    if (old.length === 0) return;
    const input = old.map((path) => `${handed.get(path)!}\t${path}\0`).join("");
    try {
      return await execGitMutation(root, ["update-index", "-z", "--index-info"], GIT_TIMEOUT, undefined, { hooksPath: noHooks, input });
    } catch (err) {
      if (tries === INDEX_TRIES || !/index\.lock/.test(reasonOf(err))) throw err;
      await delay(INDEX_WAIT_MS);
    }
  }
}
