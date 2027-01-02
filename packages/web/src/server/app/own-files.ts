/**
 * The person's own files around a build: the copy hench keeps of those that
 * were unsaved when it started (`hench unsaved`), putting them back, letting
 * go of the copy, and what a step left beside them.
 *
 * What hench prints when it refuses goes to the server's log: only its lists
 * of files are used, and that it is at work in the folder already.
 *
 * @module web/server/app/own-files
 */

import { exec } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import { resolveOwnPackageCli } from "../own-cli.js";
import { hasEnded } from "./build-processes.js";
import { isAtWork } from "./build-refusals.js";
import type { KeptFiles } from "./build-store.js";

/** Reading and copying very many files takes minutes. */
const TIMEOUT_MS = 10 * 60_000;
const MOST_OUTPUT = 64 * 1024 * 1024;

interface Copy extends KeptFiles {
  createdAt: string;
  /** All it was made for. */
  all: string[];
  /** Every file and its place in git's own list is as it was. */
  same: boolean;
}

/** Nothing was done, because n-dx is at work on the files of this folder already. */
type Busy = "busy";

/**
 * hench's answer, or null when it gave none or refused. `put-back` exits with an
 * error when a file failed, and still answers.
 */
async function hench(projectDir: string, args: string[]): Promise<Record<string, unknown> | Busy | null> {
  const cli = resolveOwnPackageCli("@n-dx/hench", "hench", "hench");
  const result = await exec(cli.bin, [...cli.args, "unsaved", ...args, "--format=json", projectDir], {
    cwd: projectDir, timeout: TIMEOUT_MS, maxBuffer: MOST_OUTPUT,
  });
  try {
    const answer: unknown = JSON.parse(result.stdout);
    if (isRecord(answer) && answer.ok !== false) return answer;
    if (isRecord(answer)) {
      console.warn(`[app-build] hench unsaved ${args[0]} refused (${String(answer.code)}): ${String(answer.said)}`);
      return answer.code === "build-running" ? "busy" : null;
    }
  } catch {
    // Not an answer: said below, with what hench said instead.
  }
  console.warn(`[app-build] hench unsaved ${args[0]} gave no answer: ${(result.stderr || result.error?.message || "").trim()}`);
  return isAtWork(result.stderr) ? "busy" : null;
}

const records = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter(isRecord) : []);
const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** Where the AI leaves the words for a step's commit. */
export const COMMIT_MESSAGE = ".hench-commit-msg.txt";

/** n-dx's own folders and files, wherever in the repository the project is: they are not the person's work. */
const OURS = /(?:^|\/)(?:\.(?:rex|hench|sourcevision|ndx)\/|\.hench-commit-msg\.txt$|claude_commands\.log)/;
export const isTheirs = (path: string): boolean => !OURS.test(path);

const theirsIn = (value: unknown): Array<Record<string, unknown>> =>
  records(value).filter((f) => typeof f.path === "string" && isTheirs(f.path));
const pathsOf = (files: ReadonlyArray<Record<string, unknown>>): string[] => files.map((f) => String(f.path));

async function copiesOf(projectDir: string): Promise<Copy[] | null> {
  const answer = await hench(projectDir, ["list"]);
  if (!isRecord(answer)) return null;
  return records(answer.copies).flatMap((copy): Copy[] => {
    if (typeof copy.run !== "string") return [];
    const files = theirsIn(copy.files), notKept = theirsIn(copy.notKept), asTheyWere = files.filter((f) => f.file === "same");
    const staged = pathsOf([...asTheyWere, ...notKept].filter((f) => f.index !== "same"));
    return [{
      run: copy.run, createdAt: typeof copy.createdAt === "string" ? copy.createdAt : "", all: pathsOf([...files, ...notKept]),
      files: pathsOf(files.filter((f) => f.file !== "same")), ...(staged.length > 0 ? { staged } : {}),
      same: asTheyWere.length === files.length && staged.length === 0,
      newer: [], replaced: Number(copy.replaced) > 0, ...(notKept.length > 0 ? { noCopy: pathsOf(notKept) } : {}),
    }];
  });
}

/** Something in it is not as it was, and the person has not decided on it yet. */
export const isOpen = ({ files, staged }: KeptFiles): boolean => files.length > 0 || staged !== undefined;

/**
 * What is kept of the builds in `known`, and of any started since `since`, oldest first. A
 * copy that holds nothing but files that are as they were is let go of, so
 * nobody is told of one they don't need, but only once the run it is named after
 * is known to have ended: until then the build may still write over them. `saved`
 * is what was saved in the project meanwhile: such a file can look the same, and
 * is not what the person left. Null when that could not be read.
 */
export async function readKept(
  projectDir: string, known: readonly KeptFiles[], since?: string, saved: readonly string[] = [],
): Promise<KeptFiles[] | null> {
  const copies = await copiesOf(projectDir);
  if (!copies) return null;
  const kept: KeptFiles[] = [];
  for (const { createdAt, all, same, staged, ...copy } of copies) {
    const before = known.find((k) => k.run === copy.run);
    if (!before && !(since !== undefined && createdAt >= since)) continue;
    const theirs = before?.saved ?? all.filter((path) => saved.includes(path));
    const isNeeded = !same || theirs.length > 0 || copy.replaced;
    if (!isNeeded && await hasEnded(projectDir, copy.run) && await letGo(projectDir, copy.run) === true) continue;
    // Once its files were all put back, what differs from it is what the person did since.
    const isSettled = before !== undefined && before.replaced && !isOpen(before);
    kept.push({
      ...copy, files: isSettled ? [] : copy.files, ...(staged && !isSettled ? { staged } : {}), newer: before?.newer ?? [], ...(theirs.length > 0 ? { saved: theirs } : {}),
      ...(before?.stagedBack ? { stagedBack: before.stagedBack } : {}),
    });
  }
  return kept;
}

/** Delete a copy for good. */
export async function letGo(projectDir: string, run: string): Promise<boolean | Busy> {
  const answer = await hench(projectDir, ["done", run, "--yes"]);
  return answer === "busy" ? answer : answer?.deleted === true;
}

export interface PutBack extends Required<Pick<KeptFiles, "newer" | "stagedBack">> {
  failed: string[];
}

/** Put every file of a copy back as it was. What stood there is kept in the same copy. */
export async function putFilesBack(projectDir: string, run: string): Promise<PutBack | Busy | null> {
  const answer = await hench(projectDir, ["put-back", run]);
  if (answer === "busy") return answer;
  if (!answer || !Array.isArray(answer.putBack)) return null;
  const notKept = theirsIn(answer.notKept), unknown = new Set(pathsOf(notKept));
  return {
    failed: records(answer.failed).flatMap((f) => names([f.path])), newer: names(answer.newer).filter((path) => !unknown.has(path)),
    stagedBack: pathsOf(notKept.filter((f) => f.index === "put-back")),
  };
}

/** Everything unsaved in the folder that is not n-dx's own and not in `mine`. Null when git did not say. */
export async function leftInFolder(projectDir: string, mine: readonly string[]): Promise<string[] | null> {
  // Without the lock git takes to refresh its list: something else may be using git here.
  const result = await exec("git", ["--no-optional-locks", "status", "--porcelain", "-z", "-uall", "--no-renames"], {
    cwd: projectDir, timeout: TIMEOUT_MS, maxBuffer: MOST_OUTPUT,
  });
  if (result.exitCode !== 0) return null;
  const known = new Set(mine);
  return result.stdout.split("\0").flatMap((line) => line.slice(3) || []).filter((path) => isTheirs(path) && !known.has(path));
}
