/**
 * What was saved in the project (committed) while a step was being built.
 * Setting a step aside takes out only what is not saved, so this stays there,
 * and with it whatever of the person's own unsaved work the AI saved along with
 * its own. Neither may go unsaid.
 *
 * @module web/server/app/build-saved
 */

import { exec } from "@n-dx/llm-client";
import { newestRunOf, startHeadOf } from "./build-processes.js";
import type { Build } from "./build-store.js";
import { isTheirs } from "./own-files.js";
import { listed } from "./plain.js";
import { savedOf } from "./stop-refusals.js";

const TIMEOUT_MS = 10 * 60_000;
const MOST_OUTPUT = 64 * 1024 * 1024;

/**
 * The files, without n-dx's own, whose saved version is another one than right
 * before the step. Asked when a build ends, not later: from then on it is the
 * person who saves. Null when that is not known.
 */
export async function savedSince(projectDir: string, { step, startedAt, before }: Build): Promise<string[] | null> {
  // A build this app did not start has no save point, and only its record says where it began.
  const head = before ? before.head : startHeadOf(projectDir, newestRunOf(projectDir, step, startedAt));
  if (head === undefined) return null;
  const args = head === null
    ? ["ls-tree", "-r", "--full-tree", "--name-only", "-z", "HEAD"]
    : ["diff", "--name-only", "--no-renames", "--no-relative", "-z", head, "HEAD"];
  const result = await exec("git", ["--no-optional-locks", ...args], { cwd: projectDir, timeout: TIMEOUT_MS, maxBuffer: MOST_OUTPUT });
  if (result.exitCode === 0) return result.stdout.split("\0").filter((path) => path !== "" && isTheirs(path));
  if (head === null && await hasNoCommit(projectDir)) return [];
  console.warn(`[app-build] what was saved during a build could not be read: ${result.stderr.trim()}`);
  return null;
}

async function hasNoCommit(projectDir: string): Promise<boolean> {
  return (await exec("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: projectDir, timeout: TIMEOUT_MS })).exitCode === 1;
}

/** What the record of a stopped build says of it. The person's own files are said by themselves, so they are not named here. */
export function savedSaid({ saved, kept }: Build): Pick<Build, "trouble"> {
  if (saved === undefined || saved?.length === 0) return {};
  if (saved === null) {
    return { trouble: "n-dx could not find out whether anything was saved in the project while this was being built." };
  }
  const theirs = new Set(savedOf(kept)), others = saved.filter((path) => !theirs.has(path));
  const names = others.length > 0 ? `: ${listed(others)}` : "";
  return { trouble: `What was saved in the project while this was being built stays there${names}.` };
}
