/**
 * What a step that is finished in the plan made, where n-dx or the computer
 * ended in the moment before it was saved in the project. It belongs to
 * something that is built, so it is never set aside. It is saved as its step's
 * own commit, the way hench would have: what hench had staged for it, without
 * what was staged by the person, and with the words the AI had ready.
 *
 * @module web/server/app/build-finished
 */

import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "@n-dx/llm-client";
import { errorMessage } from "../response-utils.js";
import type { ServerContext } from "../types.js";
import { nextStep, type Wanted } from "./build-folder.js";
import { buildOf, endBuild, putBuild, withoutTrouble, type Build } from "./build-store.js";
import { COMMIT_MESSAGE, isTheirs } from "./own-files.js";

const TIMEOUT_MS = 10 * 60_000;
const MOST_OUTPUT = 64 * 1024 * 1024;

/** Git is in the middle of something that a commit would become part of. */
const HALF_DONE = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"];

/** Whether the plan says that the step of this build is finished. */
export const isFinished = ({ plan }: Pick<Wanted, "plan">, { step }: Pick<Build, "step">): boolean =>
  plan.index.resolve(step)?.status === "completed";

/** Save what the finished step of `build` left staged. True when there was nothing to save, too. */
export async function saveFinished({ projectDir }: Pick<ServerContext, "projectDir">, { plan }: Pick<Wanted, "plan">, build: Build): Promise<boolean> {
  let scratch: string | undefined;
  try {
    const mine = new Set(build.before?.files), staged = list(await git(projectDir, ["diff", "--cached", "--name-only", "--no-renames", "--no-relative", "-z"]));
    const own = staged.filter((path) => isTheirs(path) && !mine.has(path)), others = staged.filter((path) => !own.includes(path));
    if (own.length === 0) return true;
    const gitDir = (await git(projectDir, ["rev-parse", "--absolute-git-dir"])).trim();
    const halfDone = HALF_DONE.find((name) => existsSync(join(gitDir, name)));
    if (halfDone) throw new Error(`git is in the middle of something (${halfDone})`);

    // What the person had staged is taken out of a copy of the index, so their own stays as it is.
    scratch = await mkdtemp(join(tmpdir(), "ndx-finished-"));
    const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") }, message = join(scratch, "message");
    await copyFile(join(gitDir, "index"), env.GIT_INDEX_FILE);
    if (others.length > 0) await unstage(projectDir, others, env);
    const ready = join(projectDir, COMMIT_MESSAGE), said = await readFile(ready, "utf-8").catch(() => "");
    await writeFile(message, said.trim() ? said : plan.index.resolve(build.step)?.title ?? "Finished step");
    // Git's clean-up after a commit goes by the index it is given, and would delete what only the person's own one names.
    await git(projectDir, [
      "-c", "maintenance.auto=false", "-c", "gc.auto=0", "-c", "trailer.ifexists=addIfDifferent", "commit", "-q", "-F", message, "--trailer", `N-DX-Item: ${build.step}`,
    ], { env });
    // A hook can have saved something else than what was staged.
    await unstage(projectDir, own);
    await rm(ready, { force: true });
    return true;
  } catch (err) {
    console.warn(`[app-build] the work of a finished step could not be saved: ${errorMessage(err)}`);
    return false;
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

/** The record of a build whose finished step is not saved yet, which its request says. */
export const notSavedYet = (build: Build): Build => ({
  ...withoutTrouble(build), begun: undefined, before: build.before, phase: "stopped", notSaved: true,
  trouble: "What was built isn't saved in the project yet.", troubleWhy: "n-dx ended before it was saved, and saving it since did not work.",
});

/** Save it and say on its request what became of that. Nothing is left to say once it worked. */
export async function settleFinished(ctx: ServerContext, now: Pick<Wanted, "asked" | "plan">, build: Build): Promise<boolean> {
  const isSaved = await saveFinished(ctx, now, build), request = now.plan.index.resolve(build.request);
  if (buildOf(ctx, build.request) !== build) return isSaved;
  const record = putBuild(ctx, isSaved ? { ...withoutTrouble(build), begun: undefined, phase: "stopped" } : notSavedYet(build));
  // What is left to build can be carried on.
  if (isSaved && (!request || nextStep({ ...now, request }).of === "built")) endBuild(ctx, record);
  return isSaved;
}

const list = (out: string): string[] => out.split("\0").filter(Boolean);

const unstage = (projectDir: string, paths: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> =>
  git(projectDir, ["reset", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"], {
    ...(env ? { env } : {}), input: paths.map((path) => `:(top,literal)${path}`).join("\0"),
  });

async function git(projectDir: string, args: string[], options: { env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<string> {
  const result = await exec("git", args, { cwd: projectDir, timeout: TIMEOUT_MS, maxBuffer: MOST_OUTPUT, ...options });
  if (result.exitCode !== 0) throw new Error((result.stderr || result.stdout || result.error?.message || "git gave no answer").trim());
  return result.stdout;
}
