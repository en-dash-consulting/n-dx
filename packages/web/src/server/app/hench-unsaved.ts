/**
 * `hench unsaved files | save | put-mine-back`: starts hench's CLI and reads
 * its answer. Files go to it as JSON on its standard input. Without an answer
 * nothing is taken for done.
 *
 * @module web/server/app/hench-unsaved
 */

import { exec } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import type { FileShown, ToSave } from "../../shared/index.js";
import { resolveOwnPackageCli } from "../own-cli.js";
import type { FileNow } from "./save-files-refusals.js";
import type { NotDone } from "./save-points.js";

/** The project's own checks run with a save, and can run its tests. */
const TIMEOUT_MS = 30 * 60_000;
const MOST_OUTPUT = 64 * 1024 * 1024;

/** `versions` has each file as it is now, for a second try. */
export interface NoAnswer extends NotDone {
  versions: FileNow[];
}

/** `found` and `more` are of `files`, and empty for the others. */
interface Done {
  ok: true;
  found: FileShown[];
  more: number;
}

const isFile = (value: unknown): value is Record<string, unknown> & FileNow =>
  isRecord(value) && typeof value.path === "string" && typeof value.fingerprint === "string";

/** With `given`, `files` lists none but those. */
export async function askUnsaved(
  projectDir: string, act: "files" | "save" | "put-mine-back", given?: ReadonlyArray<{ path: string }>,
): Promise<Done | NoAnswer> {
  const cli = resolveOwnPackageCli("@n-dx/hench", "hench", "hench"), only = act === "files" && given ? ["--only"] : [];
  const result = await exec(cli.bin, [...cli.args, "unsaved", act, ...only, "--format=json", projectDir], {
    cwd: projectDir, timeout: TIMEOUT_MS, maxBuffer: MOST_OUTPUT,
    // Git takes a lock to refresh its list, and something else may be using git here while this only looks.
    ...(act === "files" ? { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } } : {}), ...(given ? { input: JSON.stringify({ files: given }) } : {}),
  });
  let answer: unknown;
  try {
    answer = JSON.parse(result.stdout);
  } catch {
    // Not an answer: said below, with what hench said instead.
  }
  if (isRecord(answer)) {
    const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    if (answer.ok === false) {
      return {
        ok: false, code: String(answer.code), said: String(answer.said),
        files: list(answer.files).filter((name): name is string => typeof name === "string"), versions: list(answer.versions).filter(isFile),
      };
    }
    if (act === "files" && Array.isArray(answer.files)) return { ok: true, found: answer.files.filter(isFile), more: Number(answer.more) || 0 };
    if (answer.ok === true) return { ok: true, found: [], more: 0 };
  }
  return { ok: false, code: "no-answer", said: (result.stderr || result.error?.message || "no answer").trim(), files: [], versions: [] };
}

export const logged = (act: string, { code, said }: NoAnswer): void =>
  console.warn(`[app-save] hench unsaved ${act} refused (${code}): ${said}`);

/** The unsaved files that can be saved, less the `unsettled`, for a build that was refused over them. Undefined when there are none or nobody can say. */
export async function canBeSaved(projectDir: string, unsettled: ReadonlySet<string>): Promise<ToSave | undefined> {
  const answer = await askUnsaved(projectDir, "files");
  if (!answer.ok) logged("files", answer);
  const files = answer.ok ? answer.found.filter(({ path }) => !unsettled.has(path)) : [];
  if (!answer.ok || files.length === 0) return undefined;
  return { files, ...(answer.more > 0 ? { more: answer.more } : {}) };
}
