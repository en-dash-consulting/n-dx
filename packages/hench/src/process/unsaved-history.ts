/**
 * What commits made during a `--keep-unsaved` run hold. The agent can commit
 * for itself, on a branch of its own as well, so git's history is read.
 *
 * With plumbing commands: `git log` follows settings of the person's, such as
 * `log.diffMerges` and `diff.relative`, and then leaves files out.
 *
 * @module hench/process/unsaved-history
 */

import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { getCurrentHead } from "./exec.js";
import { readTreeFacts } from "./tree-files.js";
import { entryObjects } from "./unsaved-copy.js";
import { readCommitEntries, readList, type RecordedEntry } from "./unsaved-files.js";

/** Where the history stood at one moment. */
export interface HistoryAt {
  /** The commits HEAD and every ref were at. */
  tips: string[];
  /** Unix time in seconds. */
  time: number;
}

/** A path a commit gave another content, the object with it (`""` when it took the path out), and the commit. */
export interface CommittedObject {
  commit: string;
  path: string;
  object: string;
}

/** Commits are given the clock's time, and a clock can be put right by a little. */
const CLOCK_SLACK_S = 60;
/** Files up to this many bytes are looked at more closely. */
const SHORT = 16;
/** Shorter contents, and these words, are in many files and say nothing about where they come from. */
const SHORTEST_KNOWN = 4;
const COMMON_WORDS = new Set(["true", "false", "null"]);

/** Whether a file with this content can be told from others by it. */
export function isTelling(content: Buffer): boolean {
  if (content.length > SHORT) return true;
  const text = content.toString("latin1").trim();
  return text.length >= SHORTEST_KNOWN && !COMMON_WORDS.has(text);
}

/** The commits every ref is at: what a remote has, and the rest. The stash is told apart from both. */
async function readRefs(projectDir: string): Promise<{ local: string[]; remote: string[] }> {
  const format = "%(refname) %(objecttype) %(objectname) %(*objecttype) %(*objectname)";
  const [listed = ""] = await readList(projectDir, ["for-each-ref", `--format=${format}`]);
  const local = new Set<string>();
  const remote = new Set<string>();
  for (const line of listed.split("\n")) {
    const [name = "", type, id, tagged, taggedId] = line.split(" ");
    const commit = type === "commit" ? id : tagged === "commit" ? taggedId : undefined;
    if (commit && name !== "refs/stash") (name.startsWith("refs/remotes/") ? remote : local).add(commit);
  }
  return { local: [...local], remote: [...remote] };
}

export async function readHistory(projectDir: string): Promise<HistoryAt> {
  const time = Math.floor(Date.now() / 1000);
  const head = getCurrentHead(projectDir);
  const { local, remote } = await readRefs(projectDir);
  return { tips: [...new Set([...head ? [head] : [], ...local, ...remote])], time };
}

/** The commits that lead to `from` and not to `before`. One git no longer has leads nowhere. */
async function commitsBetween(
  projectDir: string, before: readonly string[], from: readonly string[], ...args: string[]
): Promise<string[]> {
  const known = new Set(before);
  const wanted = from.filter((id) => !known.has(id));
  if (wanted.length === 0) return [];
  const revisions = [...wanted, ...before.map((id) => `^${id}`)].map((line) => `${line}\n`).join("");
  const [listed = ""] = await readList(projectDir, ["rev-list", "--ignore-missing", ...args, "--stdin"], undefined, revisions);
  return listed.split("\n").filter(Boolean);
}

/** What each of `commits` changed. Of a merge, only what none of the merged commits had. */
async function readChanges(projectDir: string, commits: readonly string[]): Promise<CommittedObject[]> {
  if (commits.length === 0) return [];
  const found: CommittedObject[] = [];
  let commit = "";
  let object: string | undefined;
  for (const token of await readList(
    projectDir, ["diff-tree", "--stdin", "-r", "-c", "--root", "--raw", "-z", "--no-abbrev", "--no-renames"], undefined,
    commits.map((id) => `${id}\n`).join(""),
  )) {
    // A change is `:<mode> <mode> <object> <object> <letter>`, then its path. A merge has a colon, a mode and an
    // object more for each further parent.
    if (object !== undefined) {
      found.push({ commit, path: token, object: /^0+$/.test(object) ? "" : object });
      object = undefined;
    } else if (token.startsWith(":")) {
      const parents = /^:+/.exec(token)![0].length;
      object = token.split(" ")[2 * parents + 1]!;
    } else commit = token.trim();
  }
  return found;
}

/**
 * Everything the commits HEAD got since `before` hold, also what a later one
 * took out again: it stays in the history, and goes along with a push.
 */
export async function objectsCommittedSince(projectDir: string, before: readonly string[]): Promise<CommittedObject[]> {
  const head = getCurrentHead(projectDir);
  return head ? readChanges(projectDir, await commitsBetween(projectDir, before, [head])) : [];
}

/**
 * The same for the commits of every other branch, tag and ref since `start`. A
 * commit there may be somebody else's, made in another folder of this
 * repository, so what matters is what it holds and not its paths. Of what a
 * remote has only commits made since count: a fetch brings many old ones.
 */
export async function objectsCommittedElsewhere(projectDir: string, start: HistoryAt): Promise<CommittedObject[]> {
  const head = getCurrentHead(projectDir);
  const before = [...start.tips, ...head ? [head] : []];
  const { local, remote } = await readRefs(projectDir);
  const here = await commitsBetween(projectDir, before, local);
  const there = await commitsBetween(projectDir, [...before, ...here], remote, `--max-age=${start.time - CLOCK_SLACK_S}`);
  return readChanges(projectDir, [...here, ...there]);
}

/** Recorded paths that a commit HEAD got since `before` changed, even when a later one changed them back. */
export async function committedUnsavedFiles(
  projectDir: string,
  before: readonly string[],
  recorded: ReadonlyArray<Pick<RecordedEntry, "path">>,
): Promise<string[]> {
  if (recorded.length === 0) return [];
  const committed = new Set((await objectsCommittedSince(projectDir, before)).map(({ path }) => path));
  return recorded.map(({ path }) => path).filter((path) => committed.has(path));
}

/** A path as git reads it from a list with one on each line. */
const quoted = (path: string): string => `"${path.replace(/["\\]/g, "\\$&").replaceAll("\n", "\\n")}"\n`;

/**
 * The file each git object would hold the content of, if the person's unsaved
 * files were committed: as they are in the folder, and as they are staged.
 * What HEAD holds already is left out.
 */
export async function objectsOfFiles(projectDir: string, files: readonly RecordedEntry[]): Promise<Map<string, string>> {
  const { root } = await readTreeFacts(projectDir);
  const paths: string[] = [];
  const objects = new Map<string, string>();
  const staged = new Map(files.filter((file) => file.staged)
    .flatMap(({ path, index }) => entryObjects(index).map((object) => [object, path] as const)));
  if (staged.size > 0) {
    const [sizes = ""] = await readList(
      root, ["cat-file", "--batch-check=%(objectname) %(objectsize)"], undefined, [...staged.keys()].map((id) => `${id}\n`).join(""),
    );
    for (const [object, size] of sizes.split("\n").map((line) => line.split(" "))) {
      if (Number(size) > SHORT) objects.set(object!, staged.get(object!)!);
    }
  }
  for (const { path } of files) {
    const entry = await lstat(join(root, path)).catch(() => undefined);
    if (entry?.isFile() && (entry.size > SHORT || isTelling(await readFile(join(root, path))))) paths.push(path);
  }
  if (paths.length > 0) {
    const hash = (...args: string[]): Promise<string[]> =>
      readList(root, ["hash-object", "--stdin-paths", ...args], undefined, paths.map(quoted).join(""));
    // As `git add` would store them. Where a filter the repository asks for fails, nobody can add the filtered form.
    const [listed = ""] = await hash().catch(() => hash("--no-filters"));
    for (const [i, object] of listed.split("\n").filter(Boolean).entries()) objects.set(object, paths[i]!);
  }
  if (objects.size > 0) {
    for (const entry of (await readCommitEntries(root, getCurrentHead(root))).values()) objects.delete(entry.split(" ")[1]!);
  }
  return objects;
}
