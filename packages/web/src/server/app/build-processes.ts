/**
 * The processes of a stopped build: the build itself and the AI it started.
 * After an ordinary stop both are gone. After the build was killed the AI can go
 * on writing into the folder, so nothing is set aside before it is known that
 * nobody is left.
 *
 * @module web/server/app/build-processes
 */

import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { exec, resolveLayout } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import { errorMessage } from "../response-utils.js";
import { readRunDigests, type RunDigest } from "../routes-worktrees.js";
import { endGroup, groupHasMembers } from "../run-group.js";
import { isPidAlive } from "../run-staleness.js";

const GONE_WITHIN_MS = 5_000;
const LOOK_MS = 50;
const PS_MS = 5_000;

/** The newest run of a step that started at `since` or later. */
export function newestRunOf(projectDir: string, step: string, since = ""): RunDigest | undefined {
  return readRunDigests(projectDir)
    .filter((run) => run.id !== null && run.taskId === step && (run.startedAt ?? "") >= since)
    .sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""))[0];
}

function recordOf(projectDir: string, run: RunDigest | undefined): Record<string, unknown> {
  if (!run?.id) return {};
  try {
    const record: unknown = JSON.parse(readFileSync(join(resolveLayout(projectDir).henchDir, "runs", `${run.id}.json`), "utf-8"));
    return isRecord(record) ? record : {};
  } catch (err) {
    console.warn(`[app-build] the record of a build could not be read: ${errorMessage(err)}`);
    return {};
  }
}

/** The numbers a run's record names, when it was made on this computer. hench takes the AI's out when that has ended. */
export function processesOf(projectDir: string, run: RunDigest | undefined): number[] {
  if (!run || (run.host !== null && run.host !== hostname())) return [];
  const { pid: own, vendorPid } = recordOf(projectDir, run);
  return [own, vendorPid].filter((pid): pid is number => Number.isInteger(pid) && (pid as number) > 1 && pid !== process.pid);
}

/** The commit the folder was at when the run began, as its record has it. */
export function startHeadOf(projectDir: string, run: RunDigest | undefined): string | undefined {
  const { startHead } = recordOf(projectDir, run);
  return typeof startHead === "string" && /^[0-9a-f]{40,64}$/.test(startHead) ? startHead : undefined;
}

/** When a run last wrote its record, and so when the numbers in it were still its own. */
export const writtenAt = (run: RunDigest | undefined): string => run?.lastActivityAt ?? run?.startedAt ?? "";

const isThere = (pid: number): boolean => isPidAlive(pid) || groupHasMembers(pid);

/** Whether process `pid` or one of its group may still be there, when the number was the build's at `at`. True when nobody can tell. */
export async function mayBeThere(pid: number, at: string): Promise<boolean> {
  return isThere(pid) && await whoseIs(pid, Date.parse(at)) !== "other";
}

/**
 * Whether run `id` is known to have ended, and what it was started by as well:
 * a loop goes on with the next run. One without a record may only be starting.
 */
export async function hasEnded(projectDir: string, id: string): Promise<boolean> {
  const run = readRunDigests(projectDir).find((r) => r.id === id);
  if (!run) return false;
  const pids = processesOf(projectDir, run);
  if (pids.length === 0) return run.status !== null && run.status !== "running";
  for (const pid of pids) if (await mayBeThere(pid, writtenAt(run))) return false;
  return true;
}

/**
 * End what is left of a build that was just stopped. The numbers of those that
 * could not be ended. With `at`, the numbers are from a record written then: one
 * that is another program's by now is left alone, and so is one nobody can tell
 * of, which counts as not ended.
 */
export async function endAll(pids: readonly number[], at?: string): Promise<number[]> {
  const left: number[] = [];
  for (const pid of new Set(pids)) {
    const whose = at !== undefined && isThere(pid) ? await whoseIs(pid, Date.parse(at)) : "build";
    if (whose === "other") continue;
    if (whose === "unknown" ? isThere(pid) : !await endOne(pid)) left.push(pid);
  }
  return left;
}

/**
 * Those of `pids`, from a record written at `at`, that are the build's for
 * certain. Asked right before a stop, while who leads each group can still be
 * seen: what is left of it afterwards may all have started later.
 */
export async function theBuilds(pids: readonly number[], at: string): Promise<number[]> {
  const its: number[] = [];
  for (const pid of new Set(pids)) if (isThere(pid) && await whoseIs(pid, Date.parse(at)) === "build") its.push(pid);
  return its;
}

async function endOne(pid: number): Promise<boolean> {
  if (!isThere(pid)) return true;
  await endGroup(pid);
  if (!isThere(pid)) return true;
  try {
    process.kill(pid, "SIGKILL");
  } catch (err) {
    // It ended just now, or it is another user's. The wait tells which.
    console.warn(`[app-build] a process of a stopped build could not be ended: ${errorMessage(err)}`);
  }
  for (const until = Date.now() + GONE_WITHIN_MS; Date.now() < until;) {
    if (!isThere(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  return false;
}

/**
 * Whose the process or group `pid` is, when the number was the build's at
 * `moment`. What was there by then has it still; a process that started later
 * got the number after the build's was gone.
 */
async function whoseIs(pid: number, moment: number): Promise<"build" | "other" | "unknown"> {
  if (process.platform === "win32") return "unknown";
  const { stdout, exitCode } = await exec("ps", ["-A", "-o", "pid=", "-o", "pgid=", "-o", "lstart="], {
    cwd: "/", timeout: PS_MS, env: { ...process.env, LC_ALL: "C" },
  });
  if (exitCode !== 0) return "unknown";
  const found = stdout.split("\n").flatMap((line) => {
    const [id, group, ...started] = line.trim().split(/\s+/);
    return Number(id) === pid || Number(group) === pid ? [{ isItself: Number(id) === pid, started: Date.parse(started.join(" ")) }] : [];
  });
  // The answer is in whole seconds.
  if (found.some(({ started }) => started <= moment + 1_000)) return "build";
  return found.some(({ isItself, started }) => isItself && started > moment + 1_000) ? "other" : "unknown";
}
