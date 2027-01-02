/**
 * Everything that can stand between a request and its build, in the words a
 * person reads, each with a way on. Pure.
 *
 * What the start route, hench's own check and a run that ended say is only ever
 * read for which of these it is: their words hold commands, paths and ids, and
 * go to the server's log. One that is not known is {@link notStarted}.
 *
 * @module web/server/app/build-refusals
 */

import { CLI_ERROR_CODES } from "@n-dx/llm-client";
import { isRecord } from "../../shared/index.js";
import type { BuildRisk, Need, WayOn } from "../../shared/index.js";
import { configChangedFromRunOutput } from "../routes-hench.js";
import { isSandboxGateOutput } from "../sandbox-gate.js";
import { listed } from "./plain.js";
import { ActRefused, SEE_PENDING } from "./refusal.js";
import type { NotDone } from "./save-points.js";

/** What was asked for, and what the sentences need to name. */
export interface Asked {
  id: string;
  /** Never "blocked": that is accepted for one press, and no way on carries it but the one that asks for it. */
  without: readonly BuildRisk[];
  /** The request a task belongs to, when it is in the plan. */
  requestOf(taskId: string): Named | undefined;
}

export interface Named {
  id: string;
  label: string;
  /** Every step of it is finished, and what came of it waits to be kept. */
  isBuilt?: boolean;
}

type Body = Record<string, unknown>;

export const KEEPS_A_COPY = "n-dx keeps a copy of your unsaved files. Files git is set to ignore aren't copied.";
export const ALL_OF_IT = "Everything that changed in this folder since the build began is set aside with it, "
  + "also what you changed yourself. "
  + "It is kept, not thrown away.";

const open = (label: string, path: string): WayOn => ({ label, open: path });
const SEE_COMPUTER = open("See this computer", "/computer");
const SEE_AIS = open("See your AIs", "/usage");

/** Build it again the same way, or with one more thing left out, for this build only. */
export function buildAgain(id: string, without: readonly BuildRisk[], label = "Try again", note?: string): WayOn {
  return { label, act: "build-now", args: { id, ...(without.length > 0 ? { without: [...without] } : {}) }, ...(note ? { note } : {}) };
}
const again = ({ id, without }: Asked): WayOn => buildAgain(id, without);

function refuse(said: string, ways: WayOn[], needs?: Need, status: 404 | 409 = 409): ActRefused {
  return new ActRefused(status, said, ways, needs ? { needs } : {});
}

/* ------------------------------------------------- what the act finds itself */

export const restricted = (): ActRefused => refuse(
  "This project comes with settings that let the AI do more than usual on this computer. Look at them before anything is built.",
  [open("See what they allow", "/trust")], "trust",
);
const settingsChanged = (): ActRefused => refuse(
  "The settings that say what the AI may do here changed since the last build. Look at which ones before anything is built.",
  [open("See which settings changed", "/trust")], "trust",
);
export const notStarted = (asked: Asked): ActRefused =>
  refuse("n-dx could not start this, and nothing was changed.", [again(asked)]);
export const notInPlan = (): ActRefused => refuse("This request is not in the plan anymore.", [SEE_PENDING], undefined, 404);
export const planUnreadable = (asked: Asked): ActRefused =>
  refuse("This project's plan could not be read, so nothing was started.", [again(asked)]);
export const inTheProject = (): ActRefused =>
  refuse("This is already in the project.", [open("See what changed", "/about/changes")]);
export const builtAlready = (id: string): ActRefused =>
  refuse("This is built already.", [open("See the result", `/result/${id}`)]);
export const hasQuestion = (id: string, question: string): ActRefused =>
  refuse(`One thing has to be settled first: ${question}`, [open("Answer it", `/ask/${id}`)]);
export const noFinishLine = (id: string): ActRefused =>
  refuse("Nobody has said yet how to tell when this is finished.", [open("Say how", `/ask/${id}`)]);
export const waitsForSomething = (): ActRefused => refuse("This is marked as waiting for something.", [SEE_PENDING]);
/** Nobody can tell from the plan who marked it, or why. `around` when that is the one it is inside of. */
export const markedBlocked = ({ id, without }: Asked, around?: Named): ActRefused => refuse(
  `${around ? `This is part of "${around.label}", which is marked as blocked.` : "This is marked as blocked."} Somebody may have done that on purpose.`, [buildAgain(id, [...without, "blocked"], "Build it anyway")], "blocked",
);
export const waitsUntil = ({ id, label, isBuilt }: Named): ActRefused => refuse(`This waits until "${label}" is ${isBuilt ? "kept" : "finished"}.`, [
  isBuilt ? open("See the result", `/result/${id}`) : buildAgain(id, [], "Build that first"), SEE_PENDING,
]);
export const withoutSteps = (id: string): ActRefused => refuse(
  "Every step of this was called off, so there is nothing to build.", [open("See the request", `/requests/${id}`), SEE_PENDING],
);

/** `other` is null when what is built is not in the plan this server reads. `canGoSooner` once it is known that `build-sooner` would do it. */
export function busyWith(asked: Asked, other: Named | null, canGoSooner = false): ActRefused {
  if (!other) {
    const said = "n-dx is building something else in this project. It builds one thing at a time here.";
    return refuse(said, [SEE_COMPUTER, again(asked)], "busy");
  }
  return refuse(`n-dx is building "${other.label}" in this project. It builds one thing at a time here.`, [
    open("See that build", `/building/${other.id}`),
    canGoSooner ? { label: "Put this first in line", act: "build-sooner", args: { id: asked.id } } : again(asked),
  ], "busy");
}

export const mayStillWork = (id: string, when: string | undefined): ActRefused => refuse(
  `A build of this was started ${when ?? "earlier"} and has not said that it ended.`,
  [open("See that build", `/building/${id}`), { label: "Stop it", act: "stop-build", args: { id } }], "busy",
);
export const signedOut = (asked: Asked, ai: string): ActRefused =>
  refuse(`${ai} is signed out on this computer. Sign in, then build this.`, [SEE_AIS, again(asked)], "sign-in");
export const planUsedUp = (ai: string, until: string): ActRefused => refuse(
  `${ai} has used up what its plan allows for now. It takes new work again ${until}.`, [open("See your plan", "/usage")], "plan-limit",
);

/* ----------------------------------------------------- what is in the folder */

export const setAsideWay = (id: string, label: string): WayOn => ({ label, act: "stop-build", args: { id }, note: ALL_OF_IT });

/** Build over what a stopped or failed build left, which can't be set aside: from then on it is the person's. */
export const buildOver = (id: string, without: readonly BuildRisk[]): WayOn => buildAgain(
  id, [...new Set<BuildRisk>([...without, "unsaved-work"])], "Build anyway",
  `What it had done stays in the folder, and counts as your own work from then on. ${KEEPS_A_COPY}`,
);

/** What the build of `request` left is in the folder still. `canStay` once it is known that it can't be set aside. */
export function leftBehind(asked: Asked, request: string, canStay: boolean): ActRefused {
  const other = request === asked.id ? undefined : asked.requestOf(request)?.label;
  const whose = request === asked.id ? "the last build of this" : other ? `the build of "${other}"` : "another build";
  return refuse(`What ${whose} had done is still in the folder.`, [
    setAsideWay(request, "Set it aside"), ...(canStay ? [buildOver(asked.id, asked.without)] : []),
  ], "unsaved-work");
}
/** What the finished step of `request` made could not be saved in the project. `canBuild` while there is something left to build. */
export function resultNotSaved(asked: Asked, request: string, canBuild: boolean): ActRefused {
  const isOwn = request === asked.id, other = asked.requestOf(request)?.label;
  const whose = isOwn ? "the last build of this" : other ? `the build of "${other}"` : "another build";
  return refuse(`What ${whose} made isn't saved in the project yet, and saving it did not work.`, [
    isOwn ? { label: "Try again", act: "carry-on", args: { id: request } } : again(asked), ...(canBuild ? [buildOver(asked.id, asked.without)] : []),
  ], "unsaved-work");
}
export const halfSetAside = ({ id, label }: Named): ActRefused => refuse(
  `A build of "${label}" was stopped, and part of what it had done is still in this folder.`, [setAsideWay(id, "Set it aside")],
);

function unsavedWork(asked: Asked, files: readonly string[]): ActRefused {
  const who = files.length > 0 ? listed(files) : "Some files";
  return refuse(
    `${who} ${files.length === 1 ? "has" : "have"} changes that are not saved yet. `
      + "The build would work on top of them and leave them as they are.",
    [buildAgain(asked.id, [...asked.without, "unsaved-work"], "Build anyway", KEEPS_A_COPY)], "unsaved-work",
  );
}

/**
 * What hench prints when a build runs in this folder or in another project of
 * its repository, and when it is at work on the person's files or on copies of
 * them already.
 */
export const isAtWork = (printed: string): boolean => (
  /^(?:Error: )?(?:\[\w+\] )?(?:A build is running in (?:this folder|another project of this repository)|n-dx is already working on the files of this folder)\b/m
    .test(printed)
);

const stillAtWork = (asked: Asked): ActRefused =>
  refuse("n-dx is still busy in this folder, so this did not start. Try again in a moment.", [again(asked)], "busy");

const noCopyOf = (asked: Asked, what: string): ActRefused =>
  refuse(`n-dx could not keep a copy of ${what}, so it did not start. Nothing was changed.`, [again(asked)]);
const noRoom = (asked: Asked): ActRefused => refuse(
  "This computer has no room for a copy of your unsaved files, so the build did not start. Nothing was changed. "
    + "Make some room, then try again.", [again(asked)],
);

/** No save point could be made before the step. */
export function noSavePoint(asked: Asked, { code, files }: Pick<NotDone, "code" | "files">): ActRefused {
  if (code === "unreadable" && files.length > 0) return noCopyOf(asked, listed(files));
  if (code === "build-running") return stillAtWork(asked);
  return refuse("n-dx could not keep a copy of this folder first, so it did not start.", [again(asked)]);
}

/* ------------------------------------------------ what hench's check answers */

/** One entry of `refusals` in what `--resolve` prints. */
export interface Checked {
  code: string;
  message: string;
  files: string[];
}

export function checkedOf(resolution: Record<string, unknown>): { refusals: Checked[]; warnings: string[]; vendor?: string } {
  const list = (value: unknown): Body[] => (Array.isArray(value) ? value.filter(isRecord) : []);
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  const settings = isRecord(resolution.resolved) ? resolution.resolved : {};
  const vendor = isRecord(settings.vendor) ? text(settings.vendor.value) : "";
  return {
    refusals: list(resolution.refusals).map((r) => ({
      code: text(r.code), message: text(r.message),
      files: Array.isArray(r.files) ? r.files.filter((f): f is string => typeof f === "string") : [],
    })),
    warnings: list(resolution.warnings).map((w) => text(w.code)),
    ...(vendor ? { vendor } : {}),
  };
}

export const noTests = (asked: Asked): ActRefused => refuse(
  "This project has no automatic check, so nothing would test what gets built. You would be the one to try it.",
  [buildAgain(asked.id, [...asked.without, "no-tests"], "Build without a check")], "no-tests",
);

/** Judged by the start route itself, which can say more exactly what it is. */
const THE_ROUTES_OWN: ReadonlySet<string> = new Set(["task-not-found", "not-actionable", "claimed-elsewhere", "blocked"]);
/** Asked after everything else: accepting it is of no use while something else is in the way. */
const LAST = "dirty-tree";

/** The refusal to show of all hench found, or null when it has none of its own. */
export function fromCheck(asked: Asked, refusals: readonly Checked[], ai: string): ActRefused | null {
  const own = refusals.filter((r) => !THE_ROUTES_OWN.has(r.code));
  const first = own.find((r) => r.code !== LAST) ?? own[0];
  return first ? oneChecked(asked, first, ai) : null;
}

function oneChecked(asked: Asked, { code, message, files }: Checked, ai: string): ActRefused {
  switch (code) {
    case "vendor-unset":
      return refuse("No AI is chosen for this project yet.", [open("Choose one", "/usage")]);
    case "vendor-cli-missing":
      return refuse(`${ai} is not on this computer, so nothing can be built yet.`, [SEE_AIS]);
    case "provider-unsupported": case "model-vendor-mismatch":
      return refuse("The AI model this project is set to use cannot build things.", [SEE_AIS]);
    case "prd-unreadable":
      return planUnreadable(asked);
    case "tree-not-conformant":
      return oldPlan();
    case "dirty-tree":
      return unsavedWork(asked, files);
    case "git-in-progress":
      return refuse(
        /\b(?:rebase|revert)\b/.test(message)
          ? "A change to this project's history is half done in this folder. Finish that or cancel it, then build this."
          : "Changes from somewhere else are half merged into this folder. Finish that or cancel it, then build this.",
        [again(asked)], "busy",
      );
    case "unsaved-unreadable":
      return noCopyOf(asked, files.length > 0 ? listed(files) : "your unsaved files");
    case "unsaved-no-room":
      return noRoom(asked);
    case "unsaved-no-git":
      return refuse(
        "This project is not kept in git, and without that n-dx can't keep your files as they are. So it did not start.", [again(asked)],
      );
    case "unsaved-repository": {
      const one = files.length < 2;
      return refuse(
        `${files.length > 0 ? listed(files) : "A folder"} ${one ? "is a project of its own" : "are projects of their own"} `
          + `inside this one, and ${one ? "has" : "have"} work that is not saved. `
          + "n-dx can't be sure to keep all of it, so it did not start.", [again(asked)],
      );
    }
    default:
      return notStarted(asked);
  }
}

/* ------------------------------------------------- what the start route says */

export const oldPlan = (): ActRefused => refuse(
  "This project's plan was saved by another version of n-dx. It has to be brought up to date before anything is built.",
  [open("About this project", "/about")],
);

const sandboxed = (): ActRefused => refuse(
  "n-dx cannot keep the AI inside this project's folder on this computer, so it did not start.", [SEE_COMPUTER],
);

/** A refusal of the app's own part of a start, as the start route answers it. {@link fromRoute} reads it back. */
export function ownRefusal({ reply: { said, needs, ways } }: ActRefused): Body {
  return { error: said, app: { said, ways, ...(needs ? { needs } : {}) } };
}

function readOwn(app: unknown): ActRefused | null {
  if (!isRecord(app) || typeof app.said !== "string" || !Array.isArray(app.ways)) return null;
  return refuse(app.said, app.ways as WayOn[], app.needs as Need | undefined);
}

/**
 * What an answer of the start route is, or null when the build was started or
 * was already. `startOf` says when a run started, in words.
 */
export function fromRoute(
  asked: Asked, status: number, body: Body, startOf: (runId: string) => string | undefined = () => undefined,
): ActRefused | null {
  if (status >= 200 && status < 300) return null;
  const error = typeof body.error === "string" ? body.error : "";
  const own = readOwn(body.app);
  if (own) return own;
  if (body.restricted === true) return restricted();
  if (status === 409) return conflict(asked, body, error, startOf);
  if (status === 400) {
    if (/\bneeds placement\b/.test(error)) {
      return refuse("n-dx needs to know which part of the project this belongs to.", [open("Choose a part", `/ask/${asked.id}`)]);
    }
    if (/\bis applied\b/.test(error)) return inTheProject();
    if (/\bis closed\b|\bis deleted\b/.test(error)) return notInPlan();
  }
  if (status === 404) return /^Task ".*" not found in PRD$/.test(error) ? notInPlan() : planUnreadable(asked);
  if (status === 412) return oldPlan();
  if (status === 503) {
    return body.held === true ? refuse("n-dx is being updated. This can start once that is done.", [again(asked)])
      : refuse("Building is paused for this project.", [SEE_COMPUTER]);
  }
  return notStarted(asked);
}

function conflict(asked: Asked, body: Body, error: string, startOf: (runId: string) => string | undefined): ActRefused | null {
  if (/^Task is already (?:being executed|starting)\b/.test(error)) return null;
  if (body.configChanged === true) return settingsChanged();
  if (body.sandboxGate !== undefined) return sandboxed();
  if (isRecord(body.claimedBy)) {
    return refuse(body.claimedBy.reason === "uncommitted-work" ? "Another copy of this project has work on this that is not saved yet."
      : "Another copy of this project on this computer is building this now.", [SEE_COMPUTER], "busy");
  }
  if (isRecord(body.run)) return mayStillWork(asked.id, startOf(String(body.run.runId)));
  if (Array.isArray(body.blockedBy)) {
    const open = body.blockedBy.filter(isRecord).filter((b) => b.status !== "completed" && typeof b.id === "string");
    if (open.length === 0) return markedBlocked(asked);
    const other = open.map((b) => asked.requestOf(b.id as string)).find((r) => r && r.id !== asked.id);
    return other ? waitsUntil(other) : waitsForSomething();
  }
  if (/\bis being deleted\b/.test(error)) {
    return refuse("This copy of the project is being deleted, so nothing can be built in it.", [SEE_COMPUTER]);
  }
  if (/\balready matches this build's slug rule\b/.test(error)) return oldPlan();
  if (/^Task is in "completed" status\b/.test(error)) return builtAlready(asked.id);
  if (/ in this checkout\b/.test(error)) return busyWith(asked, asked.requestOf(String(body.taskId)) ?? null);
  return notStarted(asked);
}

/* --------------------------------------------------- what a run ended with */

/** Why a run stopped before it did anything, from what it printed. Undefined when that says nothing known. */
export function fromRunEnd(asked: Asked, output: string): ActRefused | undefined {
  const has = (code: string): boolean => output.includes(`[${code}]`);
  if (has(CLI_ERROR_CODES.MEMORY_THRESHOLD)) {
    return refuse("This computer is short of memory right now, so the build did not start.", [again(asked)]);
  }
  if (has(CLI_ERROR_CODES.CONCURRENCY_LIMIT)) {
    return refuse("This project is already building as much as it is set to.", [again(asked)]);
  }
  if (has(CLI_ERROR_CODES.UNSAVED_NO_ROOM)) return noRoom(asked);
  if (isAtWork(output)) return stillAtWork(asked);
  if (configChangedFromRunOutput(output)) return settingsChanged();
  if (isSandboxGateOutput(output)) return sandboxed();
  return undefined;
}
