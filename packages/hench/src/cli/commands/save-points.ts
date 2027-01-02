/**
 * `hench save-points` — save points of the folder, and setting aside and
 * bringing back what a stopped step left. The app reads the JSON; it starts
 * hench and never imports it, so a refusal is an answer too:
 * `{ ok: false, code, said, files }`, with exit code 1.
 *
 * @module hench/cli/commands/save-points
 */

import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { readRunEvents } from "../../agent/lifecycle/run-diagnosis.js";
import { asRefusal, SavePointRefused } from "../../process/save-point-refusal.js";
import {
  deleteSavePoint, findSavePoint, isHalfDone, isOfEarlier, isOfFolder, makeSavePoint, placeIn, projectFolderOf, readSavePoints,
  refuseDuringBuild, savePointsDir, type SavePoint,
} from "../../process/save-points.js";
import { bringBack, setAside, type SetAsideOptions } from "../../process/set-aside.js";
import { worktreeOf } from "../../process/unsaved-copy.js";
import type { RunRecord } from "../../schema/index.js";
import { resolveHenchPaths } from "../../store/paths.js";
import { runEventsPath } from "../../store/run-events.js";
import { loadRun } from "../../store/runs.js";
import { result } from "../output.js";
import { judgeRunRecord } from "./check-runs.js";

export const SAVE_POINTS_SUBCOMMANDS = ["save", "list", "set-aside", "bring-back", "delete"] as const;

const USAGE = "Usage: hench save-points save|list|set-aside|bring-back|delete [id] "
  + "[--for=<request-id>] [--run=<run-id>] [--yes] [--format=json] [dir]";

/** One save point, as `hench save-points list --format=json` prints it. */
export interface SavePointReport {
  id: string;
  kind: SavePoint["kind"];
  request: string;
  createdAt: string;
  /** The commit the folder was at; null before the first one. */
  head: string | null;
  /** The repository's folder it is of, the project's in it, and whether they are this one. */
  folder: string;
  project: string;
  here: boolean;
  /** It is of an earlier copy of the project that stood in this folder. */
  earlier?: boolean;
  /** Its unsaved files; of a step that was set aside, the step's. */
  files: string[];
  /** Git repositories inside the project that it does not hold. */
  notHeld: string[];
  before?: string;
  run?: string;
  /** Files the run's own record does not name. */
  unnamed?: string[];
  /** Setting aside was stopped halfway; doing it again finishes it. */
  unfinished?: boolean;
  /** It could not be set aside, and stayed in the folder. */
  undone?: boolean;
  /** It was brought back. */
  brought?: boolean;
}

type Answer = Record<string, unknown> & { ok: true };

/** The parts of `save-points <sub> [id] [dir]`. `save` and `list` take no id. */
export function parseSavePointsArgs(positional: readonly string[]): { subcommand?: string; id?: string; dir: string } {
  const [subcommand, ...rest] = positional;
  const takesId = subcommand !== undefined && !["save", "list"].includes(subcommand);
  const [id, dir] = takesId ? rest : [undefined, rest[0]];
  return { ...(subcommand === undefined ? {} : { subcommand }), ...(id === undefined ? {} : { id }), dir: resolve(dir ?? ".") };
}

const filesOf = (point: SavePoint): string[] => (point.kind === "aside" ? point.left : point.files).map(({ path }) => path).sort();

function describe(point: SavePoint, here: boolean): SavePointReport {
  return {
    id: point.id, kind: point.kind, request: point.request, createdAt: point.createdAt, head: point.head ?? null,
    folder: point.folder, project: point.project, here, files: filesOf(point), notHeld: point.repositories.map(({ path }) => path),
    ...(point.kind === "aside" ? {
      before: point.before, ...(point.run ? { run: point.run } : {}), unnamed: point.unnamed,
      ...(isHalfDone(point) ? { unfinished: true } : {}), ...(point.undone ? { undone: true } : {}),
      ...(point.brought ? { brought: true } : {}),
    } : {}),
  };
}

/**
 * The files the AI is recorded to have edited, repository-relative. Not the list
 * in the run's summary: that one is all git sees changed when a run ends, and so
 * holds what somebody else changed meanwhile.
 */
async function namedBy(dir: string, henchDir: string, run: RunRecord): Promise<string[]> {
  const events = await readRunEvents(run.eventsPath ?? runEventsPath(henchDir, run.id));
  const edited = events.flatMap(({ kind, detail }) => (kind === "file_edited" && detail ? [detail] : []));
  const { root, prefix } = await placeIn(dir);
  // An agent names a file by the folder it was started in, or by the one behind a link to it.
  const folders = [[root, ""], [realpathSync(root), ""], [dir, prefix], [realpathSync(dir), prefix]] as const;
  const inRepository = (path: string): string[] => {
    if (!isAbsolute(path)) return [path, prefix + path].map((name) => name.replace(/^\.\//, ""));
    return folders.map(([folder, above]) => above + relative(folder, path).replaceAll("\\", "/"));
  };
  return edited.flatMap(inRepository);
}

/** The stopped run. Refuses while it may still be going. */
async function readStoppedRun(dir: string, runId: string): Promise<SetAsideOptions["run"]> {
  const { henchDir } = resolveHenchPaths(dir);
  const run = await loadRun(henchDir, runId).catch((err: unknown) => {
    throw new SavePointRefused("not-found", "The record of that build can't be read, so nothing was changed.", [], err);
  });
  if (run.status === "running") {
    const { liveness } = judgeRunRecord(run, henchDir);
    if (liveness !== "orphaned") {
      throw new SavePointRefused("build-running", "The step may still be running. Stop it first, then try again.");
    }
  }
  return { id: run.id, named: await namedBy(dir, henchDir, run) };
}

const usage = (message: string): SavePointRefused => new SavePointRefused("usage", `${message}\n${USAGE}`);

async function act(positional: readonly string[], flags: Record<string, string>, isSetUp: (dir: string) => boolean): Promise<Answer> {
  const { subcommand, id, dir } = parseSavePointsArgs(positional);
  // First: what else there is to say depends on the folder, and without a known command nobody knows which one is meant.
  if (!(SAVE_POINTS_SUBCOMMANDS as readonly string[]).includes(subcommand ?? "")) {
    throw usage(subcommand ? `Unknown save-points subcommand: ${subcommand}.` : "Missing subcommand.");
  }
  if (!isSetUp(dir)) throw new SavePointRefused("not-set-up", `n-dx is not set up in ${dir}. Run 'n-dx init' there first.`);
  const request = flags.for;
  // Also says when this is no repository, before anything else is asked of git.
  savePointsDir(dir);
  if (subcommand === "list") {
    const [here, project] = [await worktreeOf(dir), (await placeIn(dir)).prefix];
    const points = (await readSavePoints(dir)).filter((point) => request === undefined || point.request === request);
    return { ok: true, savePoints: points.map((point) => ({
      ...describe(point, isOfFolder(point, here, project)), ...(isOfEarlier(point, here, project) ? { earlier: true } : {}),
    })) };
  }
  if (subcommand === "save") {
    if (!request || request === "true") throw usage("Name the request the save point is for with --for.");
    await refuseDuringBuild(dir);
    const point = await makeSavePoint(dir, request);
    const { head, files, notHeld } = describe(point, true);
    return { ok: true, id: point.id, request, head, files, notHeld };
  }
  if (!id) throw usage("Name the save point.");
  await refuseDuringBuild(dir);
  if (subcommand === "delete") {
    if (flags.yes !== "true") throw new SavePointRefused("needs-yes", "Deleting a save point can't be undone. Pass --yes to delete it.");
    await deleteSavePoint(dir, id);
    return { ok: true, id };
  }
  if (subcommand === "bring-back") {
    const { kept, ...aside } = await bringBack(dir, id);
    return { ok: true, id, files: filesOf(aside).filter((path) => !kept.includes(path)), kept };
  }
  // Before the run is looked for, which is kept in the project folder the save point is of.
  await findSavePoint(dir, id);
  const run = flags.run === undefined ? undefined : await readStoppedRun(dir, flags.run);
  const aside = await setAside(dir, id, run ? { run } : {});
  return aside
    ? { ok: true, aside: aside.id, files: filesOf(aside), unnamed: aside.unnamed }
    : { ok: true, aside: null, files: [], unnamed: [] };
}

function say(subcommand: string | undefined, answer: Answer): void {
  const files = (answer.files ?? []) as string[];
  if (subcommand === "list") {
    const points = answer.savePoints as SavePointReport[];
    if (points.length === 0) result("There are no save points.");
    for (const point of points) {
      const done = point.brought ? ", brought back" : point.undone ? ", not done" : "";
      const state = `${point.unfinished ? ", not finished" : ""}${done}`;
      const what = point.kind === "before" ? "before a build" : `a step set aside${state}`;
      const elsewhere = point.earlier ? "from an earlier copy of the project in this folder" : `in ${projectFolderOf(point)}`;
      const where = point.here ? "" : `, ${elsewhere}`;
      result(`${point.id}  ${point.createdAt}  ${what}, ${point.files.length} file(s), request ${point.request}${where}`);
    }
    return;
  }
  if (subcommand === "save") result(`Save point ${answer.id}: ${files.length} unsaved file(s).`);
  else if (subcommand === "delete") result(`Deleted the save point ${answer.id}.`);
  else if (subcommand === "bring-back") result(`Brought back ${files.length} file(s):`);
  else if (answer.aside) result(`Set aside ${files.length} file(s) in the save point ${answer.aside}:`);
  else result("The step left nothing unsaved. Nothing was changed.");
  if (subcommand !== "save") for (const file of files) result(`  ${file}`);
  const kept = (answer.kept ?? []) as string[];
  if (kept.length > 0) result("Left as they are now, because they changed meanwhile. The step's versions are still in the save point:");
  for (const path of kept) result(`  ${path}`);
  for (const path of (answer.notHeld ?? []) as string[]) result(`  Not in it, because it is a git repository of its own: ${path}`);
}

/** `isSetUp` says whether n-dx is set up in a folder. It is asked here, so that this refusal is an answer like every other. */
export async function cmdSavePoints(
  positional: readonly string[], flags: Record<string, string>, isSetUp: (dir: string) => boolean = () => true,
): Promise<void> {
  const json = flags.format === "json";
  let answer: Answer;
  try {
    answer = await act(positional, flags, isSetUp);
  } catch (err) {
    const { code, message, advice, files } = asRefusal(err);
    const said = advice ? `${message} ${advice}` : message;
    process.exitCode = 1;
    if (json) return result(JSON.stringify({ ok: false, code, said, files }, null, 2));
    result(said);
    for (const file of files) result(`  ${file}`);
    return;
  }
  if (json) result(JSON.stringify(answer, null, 2));
  else say(positional[0], answer);
}
