/**
 * What commits made during a `--keep-unsaved` run hold. The agent can commit
 * for itself, on a branch of its own as well, so git's history is read.
 *
 * With plumbing commands: `git log` follows settings of the person's, such as
 * `log.diffMerges` and `diff.relative`, and then leaves files out.
 *
 * @module hench/process/unsaved-history
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { getCurrentHead } from "./exec.js";
import { readList, type RecordedEntry } from "./unsaved-files.js";

/** Where the history stood at one moment. */
export interface HistoryAt {
  /** The commits HEAD and every ref were at. */
  tips: string[];
  /** The commit of each ref, by its full name. */
  refs: ReadonlyMap<string, string>;
  /** Unix time in seconds. */
  time: number;
}

/** A path a commit gave another content, and that commit. */
export interface CommittedObject {
  commit: string;
  path: string;
  /** What it holds there; `""` when the commit took the path out. */
  object: string;
  /** The commit is from before the run: it came in with a pull. */
  old: boolean;
}

/** Commits are given the clock's time, and a clock can be put right by a little. */
const CLOCK_SLACK_S = 60;
/** More questions than this are not put to git: what they are about is taken for new. */
const MAX_ASKED = 100_000;
/** Room for the names of every object of a very long history, 41 or 65 bytes each. */
const HISTORY_BUFFER = 400 * 1024 * 1024;
/** Files up to this many bytes are looked at more closely. */
export const SHORT = 16;
/** Shorter contents, and these words, are in many files and say nothing about where they come from. */
const SHORTEST_KNOWN = 4;
const COMMON_WORDS = new Set(["true", "false", "null"]);

/** Whether a file with this content can be told from others by it. */
export function isTelling(content: Buffer): boolean {
  if (content.length > SHORT) return true;
  const text = content.toString("latin1").trim();
  return text.length >= SHORTEST_KNOWN && !COMMON_WORDS.has(text);
}

/** The commit each ref is at. The stash is told of by itself. */
async function readRefs(projectDir: string): Promise<Map<string, string>> {
  const format = "%(refname) %(objecttype) %(objectname) %(*objecttype) %(*objectname)";
  const [listed = ""] = await readList(projectDir, ["for-each-ref", `--format=${format}`]);
  const refs = new Map<string, string>();
  for (const line of listed.split("\n")) {
    const [name = "", type, id, tagged, taggedId] = line.split(" ");
    const commit = type === "commit" ? id : tagged === "commit" ? taggedId : undefined;
    if (commit && name !== "refs/stash") refs.set(name, commit);
  }
  return refs;
}

export async function readHistory(projectDir: string): Promise<HistoryAt> {
  const time = Math.floor(Date.now() / 1000);
  const head = getCurrentHead(projectDir);
  const refs = await readRefs(projectDir);
  return { tips: [...new Set([...head ? [head] : [], ...refs.values()])], refs, time };
}

/** The commits that lead to `from` and not to `before`, with their times. One git no longer has leads nowhere. */
async function commitsBetween(
  projectDir: string, before: readonly string[], from: readonly string[], ...args: string[]
): Promise<Map<string, number>> {
  const known = new Set(before);
  const wanted = from.filter((id) => !known.has(id));
  if (wanted.length === 0) return new Map();
  const revisions = [...wanted, ...before.map((id) => `^${id}`)].map((line) => `${line}\n`).join("");
  const [listed = ""] = await readList(
    projectDir, ["rev-list", "--ignore-missing", "--timestamp", ...args, "--stdin"], undefined, revisions,
  );
  return new Map(listed.split("\n").filter(Boolean).map((line) => line.split(" ")).map(([time, id]) => [id!, Number(time)]));
}

/** What each of `commits` changed. Of a merge, only what none of the merged commits had. */
async function readChanges(
  projectDir: string, commits: ReadonlyMap<string, number>, since: number,
): Promise<CommittedObject[]> {
  if (commits.size === 0) return [];
  const found: CommittedObject[] = [];
  let commit = "";
  let object: string | undefined;
  for (const token of await readList(
    projectDir, ["diff-tree", "--stdin", "-r", "-c", "--root", "--raw", "-z", "--no-abbrev", "--no-renames"], undefined,
    [...commits.keys()].map((id) => `${id}\n`).join(""),
  )) {
    // A change is `:<mode> <mode> <object> <object> <letter>`, then its path. A merge has a colon, a mode and an
    // object more for each further parent.
    if (object !== undefined) {
      found.push({ commit, path: token, object: /^0+$/.test(object) ? "" : object, old: commits.get(commit)! < since });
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
export async function objectsCommittedSince(
  projectDir: string, before: { tips: readonly string[]; time?: number },
): Promise<CommittedObject[]> {
  const head = getCurrentHead(projectDir);
  if (!head) return [];
  return readChanges(projectDir, await commitsBetween(projectDir, before.tips, [head]), (before.time ?? 0) - CLOCK_SLACK_S);
}

/**
 * What the commits of every other branch, tag and ref since `start` hold of
 * what `pick` wants. Such a commit may be somebody else's, made in another folder of
 * this repository, so what matters is what it holds and not its paths:
 *
 * - Outside the branches here only commits made since count. A fetch brings
 *   many old ones, also as tags.
 * - What a ref held at the same path before is not new: a branch that is
 *   rebased gets new commits for old content.
 */
export async function objectsCommittedElsewhere(
  projectDir: string, start: HistoryAt, pick: (committed: CommittedObject[]) => Promise<CommittedObject[]>,
): Promise<CommittedObject[]> {
  const head = getCurrentHead(projectDir);
  const before = [...start.tips, ...head ? [head] : []];
  const refs = [...await readRefs(projectDir)];
  const since = start.time - CLOCK_SLACK_S;
  const at = (branches: boolean): string[] =>
    [...new Set(refs.filter(([name]) => name.startsWith("refs/heads/") === branches).map(([, commit]) => commit))];
  const here = await commitsBetween(projectDir, before, at(true));
  const others = await commitsBetween(projectDir, [...before, ...here.keys()], at(false), `--max-age=${since}`);
  const found = await pick(await readChanges(projectDir, new Map([...here, ...others]), since));

  const now = new Map(refs);
  const moved = [...new Set([...start.refs].filter(([name, commit]) => now.get(name) !== commit).map(([, commit]) => commit))];
  // A name with a line break cannot be asked for, and is taken for new.
  const asked = found.filter(({ path }) => !path.includes("\n")).flatMap((item) => moved.map((commit) => ({ item, commit })));
  if (asked.length === 0 || asked.length > MAX_ASKED) return found;
  const [answers = ""] = await readList(
    projectDir, ["cat-file", "--batch-check=%(objectname)"], undefined,
    asked.map(({ item, commit }) => `${commit}:${item.path}\n`).join(""),
  );
  const heldBefore = new Set(answers.split("\n").flatMap((line, i) => line === asked[i]?.item.object ? [asked[i]!.item] : []));
  return found.filter((item) => !heldBefore.has(item));
}

/**
 * Recorded paths that a commit HEAD got since `before` changed, even when a
 * later one changed them back. In a commit from before the run only what the
 * person's file itself held counts (`theirs`): another version is not theirs.
 */
export async function committedUnsavedFiles(
  projectDir: string,
  before: { tips: readonly string[]; time?: number },
  recorded: ReadonlyArray<Pick<RecordedEntry, "path" | "ignored">>,
  theirs?: ReadonlyMap<string, string>,
): Promise<string[]> {
  if (recorded.length === 0) return [];
  // Of a file git ignored only the removal is recorded. A commit that holds the file is told of with the ignored ones.
  const removals = new Set(recorded.filter(({ ignored }) => ignored).map(({ path }) => path));
  const committed = new Set((await objectsCommittedSince(projectDir, before))
    .filter(({ old, object, path }) => (!old || theirs?.has(object)) && (object === "" || !removals.has(path)))
    .map(({ path }) => path));
  return recorded.map(({ path }) => path).filter((path) => committed.has(path));
}

/** Whether this is a clone that left out old files, which git fetches when it needs them. */
async function isPartialClone(root: string): Promise<boolean> {
  const names = await readList(root, ["config", "--list", "--name-only", "-z"]);
  return names.some((name) => /^(remote\..+\.promisor|extensions\.partialclone)$/is.test(name));
}

/** Those of `objects` that a commit which leads to one of `tips` holds. Git is asked once about all of them. */
export async function committedAmong(root: string, objects: readonly string[], tips: readonly string[]): Promise<Set<string>> {
  // Without a tip git would start at HEAD.
  if (tips.length === 0 || objects.length === 0) return new Set();
  const from = tips.map((id) => `${id}\n`).join("");
  if (objects.length === 1 && !await isPartialClone(root)) {
    const args = ["log", "-1", "-m", "--format=%H", `--find-object=${objects[0]}`, "--stdin"];
    const commits = await readList(root, args, undefined, from).catch(() => undefined);
    if (commits) return new Set(commits.length > 0 ? objects : []);
  }
  // A partial clone has not every old blob. Git would fetch each, and so it only names them, with a `?` in front.
  const args = ["rev-list", "--objects", "--no-object-names", "--ignore-missing", "--missing=print", "--stdin"];
  const [listed = ""] = await readList(root, args, undefined, from, { maxBuffer: HISTORY_BUFFER });
  const held = new Set(listed.split("\n"));
  return new Set(objects.filter((object) => held.has(object) || held.has(`?${object}`)));
}

export type ObjectFormat = "sha1" | "sha256";

/** How git names objects in this repository. */
export async function readObjectFormat(root: string): Promise<ObjectFormat> {
  return (await readList(root, ["rev-parse", "--show-object-format"]))[0]?.trim() === "sha256" ? "sha256" : "sha1";
}

/** The id git gives an object that holds `content`. */
export const objectId = (content: Buffer, format: ObjectFormat): string =>
  createHash(format).update(`blob ${content.length}\0`).update(content).digest("hex");

/** What git LFS commits in place of a file. Worked out here: its filter would store a copy of the file. */
async function lfsPointer(absPath: string): Promise<Buffer> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(absPath) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    size += chunk.length;
  }
  return Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${hash.digest("hex")}\nsize ${size}\n`);
}

/** A path as git reads it from a list with one on each line. */
const quoted = (path: string): string => `"${path.replace(/["\\]/g, "\\$&").replaceAll("\n", "\\n")}"\n`;

/**
 * The objects each of these files becomes when it is committed, after line ends
 * and the filters `.gitattributes` names: one, and for a file git LFS takes
 * its own bytes as well. Git writes nothing for it, and is asked once for all.
 */
export async function objectsByPath(root: string, paths: readonly string[], format: ObjectFormat): Promise<Map<string, string[]>> {
  const objects = new Map<string, string[]>();
  if (paths.length === 0) return objects;
  const hash = async (files: readonly string[], ...args: string[]): Promise<void> => {
    if (files.length === 0) return;
    const [listed = ""] = await readList(root, ["hash-object", "--stdin-paths", ...args], undefined, files.map(quoted).join(""));
    for (const [i, object] of listed.split("\n").filter(Boolean).entries()) objects.set(files[i]!, [object]);
  };
  const attributes = await readList(root, ["check-attr", "-z", "--stdin", "filter"], undefined, paths.map((path) => `${path}\0`).join(""));
  const filters = new Map<string, string>();
  for (let i = 0; i < attributes.length; i += 3) filters.set(attributes[i]!, attributes[i + 2]!);
  const isFiltered = (path: string): boolean => !["unspecified", "unset"].includes(filters.get(path)!);
  const lfs = paths.filter((path) => filters.get(path) === "lfs");
  // Where a filter the repository asks for fails, nobody can commit the filtered form. The other files still get theirs.
  for (const some of [paths.filter((path) => !isFiltered(path)), paths.filter((path) => isFiltered(path) && filters.get(path) !== "lfs")]) {
    await hash(some).catch(() => hash(some, "--no-filters"));
  }
  await hash(lfs, "--no-filters");
  for (const path of lfs) objects.get(path)!.push(objectId(await lfsPointer(join(root, path)), format));
  return objects;
}

/** {@link objectsByPath}, by object. */
export async function objectsWhenCommitted(root: string, paths: readonly string[], format: ObjectFormat): Promise<Map<string, string>> {
  return new Map([...await objectsByPath(root, paths, format)].flatMap(([path, objects]) => objects.map((object) => [object, path] as const)));
}

/** What git changes a file by when it commits it, besides the line ends of a text it recognizes. */
const CONVERSIONS = ["filter", "ident", "working-tree-encoding", "text", "eol"];

/**
 * {@link objectsWhenCommitted} for files so large that git takes a minute to
 * read them. The caller knows the objects of their own bytes and of plain line
 * ends, so git reads only those `.gitattributes` has it change otherwise.
 */
export async function objectsOfConverted(root: string, paths: readonly string[], format: ObjectFormat): Promise<Map<string, string>> {
  const objects = new Map<string, string>();
  if (paths.length === 0) return objects;
  const listed = await readList(
    root, ["check-attr", "-z", "--stdin", ...CONVERSIONS], undefined, paths.map((path) => `${path}\0`).join(""),
  );
  const converted = new Set<string>();
  for (let i = 0; i < listed.length; i += 3) {
    const [path, name, value] = listed.slice(i, i + 3);
    if (name === "filter" && value === "lfs") objects.set(objectId(await lfsPointer(join(root, path!)), format), path!);
    else if (!["unspecified", "unset", "auto"].includes(value!)) converted.add(path!);
  }
  for (const path of objects.values()) converted.delete(path);
  for (const [object, path] of await objectsWhenCommitted(root, [...converted], format)) objects.set(object, path);
  return objects;
}
