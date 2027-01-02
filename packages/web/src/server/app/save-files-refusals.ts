/**
 * What a person is told when files they added could not be saved in the project,
 * each with a way on. Pure.
 *
 * Only the code, the files and the fingerprints of hench's answer are used. Its
 * own sentences hold commands and git's text, and go to the server's log.
 *
 * @module web/server/app/save-files-refusals
 */

import type { AppActs, FileShown, WayOn } from "../../shared/index.js";
import { buildAgain } from "./build-refusals.js";
import { listed } from "./plain.js";
import { ActRefused } from "./refusal.js";

export interface NotSaved {
  code: string;
  /** The files it is about. */
  files: readonly string[];
  /** Every file that was to be saved, as it is now. */
  versions: readonly FileShown[];
}

const one = <T>(files: readonly unknown[], it: T, them: T): T => (files.length === 1 ? it : them);
const NOTHING = "nothing was saved";
/** hench's word for a file that is not there. */
const ABSENT = "<absent>";

const save = (id: string, label: string, files: readonly FileShown[], note?: string): WayOn => ({
  label, act: "save-files", ...(note ? { note } : {}),
  args: {
    id, files: files.map(({ path, fingerprint, staged, mine }) => (
      { path, fingerprint, ...(staged ? { staged } : {}), ...(mine ? { mine } : {}) })),
  },
});
/** As it was asked for. */
const again = ({ id, files }: AppActs["save-files"]): WayOn => save(id, "Try again", files);

const refuse = (said: string, ways: WayOn[], more: ConstructorParameters<typeof ActRefused>[3] = {}): ActRefused =>
  new ActRefused(409, said, ways, more);

function changedAmong(paths: readonly string[], asked: readonly FileShown[], versions: readonly FileShown[]): string[] {
  const shown = new Map(asked.map(({ path, fingerprint }) => [path, fingerprint]));
  return versions.filter(({ path, fingerprint }) => paths.includes(path) && shown.get(path) !== fingerprint).map(({ path }) => path);
}

export const STILL_BUSY = "n-dx is still busy in this folder. Try again in a moment.";

export function notSaved(asked: AppActs["save-files"], { code, files, versions }: NotSaved): ActRefused {
  const { id } = asked, all = asked.files.map(({ path }) => path), about = files.length > 0 ? files : all, names = listed(about);
  /** The others can still be saved. Without any, a build finds out what is left. */
  const others = asked.files.filter(({ path }) => !about.includes(path));
  const withoutThese = others.length > 0
    ? save(id, one(others, `Save ${others[0]!.path}`, `Save the other ${others.length} files`), others) : buildAgain(id, [], "Build it");
  /** Those of them that are not as the page showed them, which a refusal about something else has to say too. */
  const changed = changedAmong(about, asked.files, versions), isAll = changed.length === about.length;
  const changedThen = `${listed(changed)} changed since this page showed ${one(changed, "it", "them")}, and `;
  switch (code) {
    case "changed-since":
      return refuse(
        `${names} changed since this page showed ${one(about, "it", "them")}, so ${NOTHING}. Look at ${one(about, "it", "them")} first, then save.`,
        [save(id, one(all, "Save it as it is now", "Save them as they are now"), versions)], { needs: "changed-since" },
      );
    case "ignored":
      return refuse(
        `This project is set to leave ${names} out, often because a file like that holds passwords. So ${NOTHING}. `
          + `If ${one(about, "it belongs", "they belong")} in the project, take ${one(about, "it", "them")} off its list of ignored files first.`,
        others.length > 0 ? [withoutThese, again(asked)] : [again(asked)],
      );
    case "deleted":
      return refuse(`${names} ${one(about, "is", "are")} not in the folder anymore, so ${NOTHING}.`, [withoutThese]);
    case "inner-repository":
      return refuse(
        `${names} ${one(about, "belongs", "belong")} to a project of its own inside this one, so ${NOTHING}. Save ${one(about, "it", "them")} there.`,
        [withoutThese],
      );
    case "build-running":
      return refuse(STILL_BUSY, [again(asked)], { needs: "busy" });
    case "git-busy":
      return refuse(
        `Another change to this project's history is half done in this folder, so ${NOTHING}. Finish that or cancel it, then try again.`,
        [again(asked)],
      );
    case "git-locked":
      return refuse(
        `Another program is using git in this folder, or left its lock there when it ended, so ${NOTHING}. Close that program and try again. `
          + `If none is running, delete the file ${files[0] ?? ".git/index.lock"}.`, [again(asked)],
      );
    case "no-name":
      return refuse(
        `Git doesn't know your name and email on this computer, and every change is saved under them. So ${NOTHING}. `
          + "Enter both in git's settings, then try again.", [again(asked)],
      );
    case "taken-out":
      return refuse(
        `${changed.length > 0 ? changedThen : ""}${isAll ? one(about, "it", "they") : names} ${one(about, "is", "are")} marked in git to be `
          + "taken out of the project. That is often done with files that hold passwords. So nothing was saved yet. "
          + `Saving ${one(about, "it puts it", "them puts them")} back in.`,
        [
          ...(others.length > 0 ? [withoutThese] : []),
          save(
            id, one(about, "Put it back in the project", "Put them back in the project"), versions.filter(({ path }) => about.includes(path)),
            one(about, "It becomes part of the project's history, with what is in it now.", "They become part of the project's history, with what is in them now."),
          ),
        ],
      );
    case "staged-other":
      return refuse(
        changed.length > 0
          ? `${changedThen}another version of ${isAll ? one(about, "it", "them") : names} is prepared in git. Nothing was saved yet.`
          : `Another version of ${names} is prepared in git, so nothing was saved yet.`,
        [save(
          id, one(all, "Save the version in the folder", "Save the versions in the folder"), versions,
          one(about, "The prepared version is replaced by the one in the folder.", "The prepared versions are replaced by those in the folder."),
        )],
      );
    case "hook-refused":
      // A check can also fail for what it may not do from here, as write to the home folder.
      return refuse(
        `The project's own check didn't let ${names} through, so ${NOTHING}. `
          + `Something in ${one(about, "it", "them")} may not be accepted, or the check can't run from the app.`, [again(asked)],
      );
    case "hook-words":
      return refuse(
        `This project checks the words that every change is saved with, and that check stopped this one. So ${NOTHING}.`, [again(asked)],
      );
    case "hook-changed":
      return changedByCheck(id, names, versions);
    case "hook-in-the-way":
      // It would do the same each time, so there is no way to try again.
      return refuse(`The app can't save ${listed(all)} because of the project's own check. Nothing was saved.`, []);
    case "changed-meanwhile":
      return refuse(`Something else was saved in this project at the same moment, so ${NOTHING}. Try again.`, [again(asked)]);
    case "in-the-way":
      return refuse(`${names} ${one(about, "has", "have")} the name of a folder the project still knows, or the reverse. So ${NOTHING}.`, [withoutThese]);
    case "unreadable":
      return refuse(`n-dx can't read ${names}, so ${NOTHING}.`, [again(asked)]);
    case "not-noted":
      return refuse(`${listed(all)} ${one(all, "is", "are")} saved in the project, but n-dx could not finish after that. Try again.`, [save(id, "Try again", versions)]);
    case "no-answer":
      return refuse(`n-dx could not find out whether ${listed(all)} ${one(all, "was", "were")} saved. Trying again is safe.`, [again(asked)]);
    default:
      return refuse(`n-dx could not save ${listed(all)}. Nothing was changed.`, [again(asked)]);
  }
}

function changedByCheck(id: string, names: string, versions: readonly FileShown[]): ActRefused {
  const changed = versions.filter((file) => file.mine !== undefined), gone = versions.filter((file) => file.fingerprint === ABSENT);
  const replaced = one(changed, "It replaces what is in the file", "They replace what is in the files");
  const back: WayOn = {
    label: one(changed, "Put my version back", "Put my versions back"), act: "my-version-back",
    args: { id, files: changed.map(({ path, fingerprint, mine }) => ({ path, fingerprint, mine })) },
    note: `${gone.length < changed.length ? `${replaced} now, also what you typed meanwhile. ` : ""}Nothing is saved then.`,
  };
  // Whether the check changed them or the person did while it ran can't be told.
  return refuse(
    `${names} changed while the project's own check ran, so nothing was saved yet.`,
    gone.length > 0 ? [back] : [save(id, one(changed, "Save the changed version", "Save the changed versions"), versions), back],
  );
}

/** Their own version stays in git's store, and the file as it is now. */
export function notPutBack(args: AppActs["my-version-back"], { code, files }: Pick<NotSaved, "code" | "files">): ActRefused {
  const all = args.files.map(({ path }) => path), names = listed(files.length > 0 ? files : all);
  const retry: WayOn = { label: "Try again", act: "my-version-back", args: { ...args } };
  if (code === "build-running") return refuse(STILL_BUSY, [retry], { needs: "busy" });
  // Either all of them are put back or none, so the others can still be.
  const others = files.length > 0 ? args.files.filter(({ path }) => !files.includes(path)) : [];
  const ways: WayOn[] = [
    ...(others.length > 0 ? [{
      label: one(others, `Put my version of ${others[0]!.path} back`, `Put the other ${others.length} back`), act: "my-version-back" as const,
      args: { id: args.id, files: others },
    }] : []),
    buildAgain(args.id, [], "Build it"),
  ];
  if (code === "changed-since") {
    return refuse(
      `${names} changed again since then, so ${others.length > 0 ? "nothing was put back" : `your version was not put back over ${one(files, "it", "them")}`}.`,
      ways, { needs: "changed-since" },
    );
  }
  if (code === "not-found") return refuse(`n-dx no longer has your version of ${names}.`, ways);
  return refuse(`n-dx could not put your version of ${listed(all)} back.`, [retry]);
}

/** One in line has its save point made when its turn comes, so nothing is saved under its hands. */
export const waitsHere = (id: string): ActRefused => refuse(
  `This waits for its turn to be built, so ${NOTHING}. Take it out of the line first.`,
  [{ label: "Stop waiting", act: "stop-build", args: { id } }], { needs: "busy" },
);
