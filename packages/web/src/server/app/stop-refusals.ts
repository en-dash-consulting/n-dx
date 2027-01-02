/**
 * What a person is told when a build is stopped and what its step had done can't
 * be set aside: the refusal of `stop-build`, and what the request's record says
 * from then on. Pure.
 *
 * Only the code and the files of hench's answer are used. Its own sentences hold
 * ids and commands, and go to the server's log.
 *
 * @module web/server/app/stop-refusals
 */

import type { WayOn } from "../../shared/index.js";
import { ALL_OF_IT, buildOver } from "./build-refusals.js";
import type { Build, KeptFiles } from "./build-store.js";
import { listed } from "./plain.js";
import { ActRefused, SEE_PENDING } from "./refusal.js";
import type { NotDone } from "./save-points.js";

/** Why a step's work stayed in the folder: a code of the save points, or one of ours. */
export interface StillThere extends Pick<NotDone, "code" | "files"> {
  /** Only a part of it is in the folder: nothing new can start before the rest is out as well. */
  isHalf?: true;
}

/** The step started without a save point, so nothing tells its work from the person's. */
export const NO_COPY = "no-copy";
/** A process of the build is still there. hench's own `build-running` says something else: that n-dx is at work in the folder. */
export const NOT_ENDED = "not-ended";

export const IN_FOLDER = "What it had done is still in the folder.";
const NOT_KNOWN = "n-dx could not find out whether what it had done was set aside.";
/** The copy itself is the trouble, so trying again never works. */
const FOR_GOOD: ReadonlySet<string> = new Set(["copy-damaged", "not-found", "other-folder", "no-repository", NO_COPY]);

/** What can be over by the next try, without the person doing anything about their own files. */
const PASSES: ReadonlySet<string> = new Set([
  "changed-meanwhile", "not-saved", "git-busy", "half-done", "not-undone", "not-written", "not-noted", "no-answer",
  "build-running", NOT_ENDED,
]);

/** Whether trying again changes nothing as long as the folder is as it is. Then the person can also build over it. */
export const isStuck = ({ code, isHalf }: StillThere): boolean => !isHalf && !PASSES.has(code) && !FOR_GOOD.has(code);

const some = (files: readonly string[], other: string): string => (files.length > 0 ? listed(files) : other);
const verb = (files: readonly string[], one: string, many: string): string => (files.length > 1 ? many : one);

/** What follows "because". Undefined when nothing more is known than that it did not work. */
function reasonOf({ code, files }: StillThere): string | undefined {
  switch (code) {
    case "files-differ":
      return `${some(files, "a file")} can't be told apart from your own work`;
    case "changed-meanwhile": case "not-saved":
      return `${some(files, "something in this folder")} ${verb(files, "keeps", "keep")} changing`;
    case "git-busy":
      return "git is busy in this folder";
    case "build-running":
      return "n-dx is still busy in this folder";
    case "in-the-way":
      return `${some(files, "a file")} ${verb(files, "is", "are")} in the way, and n-dx keeps no copy of files git ignores`;
    case "repository-changed":
      return `${some(files, "a folder")} ${verb(files, "is a project of its own", "are projects of their own")} `
        + "inside this one and changed too";
    case "unreadable":
      return `${some(files, "a file")} can't be read`;
    case "copy-damaged": case "not-found": case "other-folder": case "no-repository":
      return "the copy from before the build can't be used";
    case NO_COPY:
      return "n-dx has no copy of it from before the build";
    default:
      return undefined;
  }
}

const isPartly = (code: string): boolean => code === "not-undone" || code === "not-written";
const isUnknown = (code: string): boolean => code === "not-noted" || code === "no-answer";
const capital = (text: string): string => (/^(?:git|a|the|something)\b/.test(text) ? text[0]!.toUpperCase() + text.slice(1) : text);

/** What the request's record says while the work is in the folder. */
export function recordOf(still: StillThere): Pick<Build, "trouble" | "troubleWhy" | "stillInFolder" | "cantSetAside"> {
  const { code, files } = still;
  const again = FOR_GOOD.has(code) ? {} : { stillInFolder: true as const, ...(isStuck(still) ? { cantSetAside: true as const } : {}) };
  if (code === NOT_ENDED) return { trouble: IN_FOLDER, troubleWhy: "The AI has not ended yet.", ...again };
  if (isUnknown(code)) return { trouble: NOT_KNOWN, ...again };
  if (isPartly(code)) {
    const troubleWhy = `${capital(some(files, "a file"))} could not be written. n-dx has a copy of it.`;
    return { trouble: "Part of what it had done is still in the folder.", troubleWhy, ...again };
  }
  const reason = reasonOf(still);
  return { trouble: IN_FOLDER,
    troubleWhy: reason ? `${capital(reason)}, so it could not be set aside.` : "n-dx could not set it aside.", ...again };
}

/** `running` is what the dashboard's run control has in this folder. */
export function notSetAside(id: string, still: StillThere, running: "run" | "build" | null): ActRefused {
  const { code, files } = still;
  const again: WayOn = { label: "Try again", act: "stop-build", args: { id }, note: ALL_OF_IT };
  if (code === NOT_ENDED) {
    return new ActRefused(409, `The build is stopped, but the AI has not ended yet. ${IN_FOLDER}`, [again]);
  }
  if (isUnknown(code)) return new ActRefused(409, NOT_KNOWN, [again]);
  if (isPartly(code)) {
    return new ActRefused(409, "The build is stopped. Part of what it had done is still in the folder, because "
      + `${some(files, "a file")} could not be written. n-dx has a copy of it.`, [again]);
  }
  const said = `The build is stopped. ${IN_FOLDER.slice(0, -1)}, because ${reasonOf(still) ?? "n-dx could not set it aside"}.`;
  if (FOR_GOOD.has(code)) return new ActRefused(409, said, [SEE_PENDING]);
  if (code === "changed-meanwhile" || code === "not-saved") {
    const stopApp: WayOn = { label: "Stop the app that is running", act: "stop-trying", args: {} };
    if (running === "run") return new ActRefused(409, said, [stopApp, again]);
    if (running === "build") return new ActRefused(409, `${said} The dashboard is running something in this folder.`, [again]);
  }
  return new ActRefused(409, said, isStuck(still) ? [again, buildOver(id, [])] : [again]);
}

/* ------------------------------------------------- the person's own files */

export const filesOf = (kept: readonly KeptFiles[]): string[] => [...new Set(kept.flatMap((k) => k.files))];

/** Those that were saved in the project while it was built. The person had not done that. */
export const savedOf = (kept: readonly KeptFiles[]): string[] => [...new Set(kept.flatMap((k) => k.saved ?? []))];

/** Those of which only what is staged is not as it was. They are in the way of nothing. */
export const stagedOf = (kept: readonly KeptFiles[]): string[] => [...new Set(kept.flatMap((k) => k.staged ?? []))];

export const putThemBack = (id: string): WayOn => ({
  label: "Put them back as they were", act: "files-back", args: { id },
  note: "What you changed in them yourself since the build began goes out of the folder too. "
    + "n-dx keeps that version as well, on this computer.",
});
export const leaveThem = (id: string, kept: readonly KeptFiles[]): WayOn => ({
  label: "They are fine as they are", act: "files-fine", args: { id },
  ...(kept.some((k) => k.replaced) ? { note: "This also deletes what was there before you put your files back." } : {}),
});

/** The person's own files by name, to go before what happened to them. */
export const theirs = (files: readonly string[]): string =>
  (files.length > 3 ? `${listed(files)} of your own files` : `${listed(files)}, ${verb(files, "a file", "files")} of your own,`);

/** What the record says of the person's own files. Undefined when there is nothing to say. */
export function keptSaid(kept: readonly KeptFiles[]): string | undefined {
  const files = filesOf(kept), saved = savedOf(kept), staged = stagedOf(kept).filter((path) => !saved.includes(path));
  const said = [
    ...(saved.length > 0 ? [`${theirs(saved)} ${verb(saved, "was", "were")} saved in the project while this was being built, `
      + `though you had not saved ${verb(saved, "it", "them")} yet.`] : []),
    ...(files.length > 0 ? [`${theirs(files)} changed while this was being built. `
      + `n-dx kept a copy of ${verb(files, "it as it was", "them as they were")}, on this computer.`] : []),
    ...(staged.length > 0 ? [`What is staged for ${listed(staged)} changed while this was being built. `
      + "n-dx kept a copy of it as it was, on this computer."] : []),
  ];
  const newer = [...new Set(kept.flatMap((k) => k.newer))], back = [...new Set(kept.flatMap((k) => k.stagedBack ?? []))];
  if (said.length === 0 && newer.length > 0) {
    said.push(newer.length === 1
      ? `${newer[0]} is as you had it. The project has a newer version of it by now, so look at both before you save it.`
      : `${listed(newer)} are as you had them. The project has newer versions of them by now, so look at both before you save them.`);
  }
  if (back.length > 0) {
    said.push(`What you had staged for ${listed(back)} is back. n-dx has ${verb(back, "no copy of the file itself", "no copies of the files themselves")}, `
      + `because git ignores ${verb(back, "it", "them")}, so check that ${verb(back, "it is as you had it", "they are as you had them")}.`);
  }
  return said.length > 0 ? said.join(" ") : undefined;
}

/** Putting them back does not take them out of the project again. */
export function savedAsWell(id: string, kept: readonly KeptFiles[]): ActRefused {
  const files = savedOf(kept), isKnown = !kept.some(({ noCopy = [] }) => noCopy.some((path) => files.includes(path)));
  const said = isKnown
    ? `${listed(files)} ${verb(files, "is", "are")} in the folder as you had ${verb(files, "it", "them")}, `
      + `but ${verb(files, "it is", "they are")} saved in the project too.`
    : `${listed(files)} ${verb(files, "is", "are")} saved in the project.`;
  return new ActRefused(409, `${said} n-dx can't undo that here.`, [leaveThem(id, kept)]);
}

/** Setting aside is refused as long as the person's own files differ, so those come first. */
export function filesFirst(id: string, kept: readonly KeptFiles[]): ActRefused {
  const said = "The build is stopped. What it had done is still in the folder, "
    + `because files of your own changed while it was being built: ${listed(filesOf(kept))}.`;
  return new ActRefused(409, said, [putThemBack(id), leaveThem(id, kept)]);
}
