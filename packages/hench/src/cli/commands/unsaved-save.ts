/**
 * `hench unsaved files | save | put-mine-back`: saving files somebody added, as
 * the app does it for them. The files come as JSON on stdin, as `files` and a
 * refusal print them: `{ "files": [{ "path", "fingerprint", ... }] }`.
 *
 * @module hench/cli/commands/unsaved-save
 */

import { text } from "node:stream/consumers";
import { listSavable } from "../../process/savable-files.js";
import { putMineBack } from "../../process/save-files-back.js";
import { saveFiles } from "../../process/save-files.js";
import { FilesNotSaved, SavePointRefused, type FileVersion } from "../../process/save-point-refusal.js";
import { readKnownTree } from "../../process/known-tree.js";
import { refuseDuringBuild } from "../../process/save-points.js";
import { result } from "../output.js";

export const SAVE_SUBCOMMANDS = ["files", "save", "put-mine-back"] as const;
type SaveSubcommand = (typeof SAVE_SUBCOMMANDS)[number];

export const isSaveSubcommand = (name: string | undefined): name is SaveSubcommand =>
  (SAVE_SUBCOMMANDS as readonly (string | undefined)[]).includes(name);

const FIELDS = ["path", "fingerprint", "staged", "mine"] as const;

/** The files on stdin. Each has its path, and as text what else `needs` names. */
async function readFiles(needs: readonly (typeof FIELDS)[number][]): Promise<FileVersion[]> {
  let given: unknown;
  try {
    given = (JSON.parse(await text(process.stdin)) as { files?: unknown } | null)?.files;
  } catch (err) {
    throw new FilesNotSaved("usage", "The files have to be named as JSON on the standard input.", [], [], err);
  }
  const isFile = (file: unknown): file is FileVersion => {
    const fields = (file ?? {}) as Record<string, unknown>;
    return needs.every((name) => typeof fields[name] === "string")
      && FIELDS.every((name) => fields[name] === undefined || typeof fields[name] === "string");
  };
  if (Array.isArray(given) && given.every(isFile)) return given;
  throw new FilesNotSaved("usage", `Each file needs these fields: ${needs.join(", ")}.`);
}

export async function actOnFiles(subcommand: SaveSubcommand, dir: string, flags: Record<string, string>): Promise<void> {
  if (!(await readKnownTree(dir)).inRepository) {
    throw new SavePointRefused("no-repository", "This folder is not a git repository, so nothing can be saved in it.");
  }
  const json = flags.format === "json";
  if (subcommand === "files") {
    const only = flags.only === "true" ? (await readFiles(["path"])).map(({ path }) => path) : undefined;
    await refuseDuringBuild(dir);
    const found = await listSavable(dir, only ? { only } : {});
    if (json) return result(JSON.stringify(found, null, 2));
    if (found.files.length === 0) return result("There is no unsaved file here that can be saved.");
    for (const { path } of found.files) result(path);
    return found.more > 0 ? result(`and ${found.more} more`) : undefined;
  }
  if (subcommand === "save") {
    const saved = await saveFiles(dir, await readFiles(["path", "fingerprint"]));
    if (json) return result(JSON.stringify({ ok: true, ...saved }, null, 2));
    for (const path of saved.files) result(`Saved: ${path}`);
    return;
  }
  const files = (await readFiles(["path", "fingerprint", "mine"])).map(({ path, fingerprint, mine }) => ({ path, fingerprint, mine: mine! }));
  const back = await putMineBack(dir, files);
  if (json) return result(JSON.stringify({ ok: true, ...back }, null, 2));
  for (const path of back.files) result(`Put back: ${path}`);
}
