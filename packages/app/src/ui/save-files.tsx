import { useState } from "react";
import type { AppActName, FileShown, ToSave } from "../contract.js";
import { Button, Noted, useFew } from "./kit.js";
import { useLive } from "./live-context.js";
import type { Acting } from "./refused.js";
import { count, list } from "./words.js";

/*
 * SAVING FILES SOMEBODY ADDED, in the project's history. One file has a button
 * with its name. Of several none is chosen for the person: what is saved can't
 * be taken out of the history from here, and some of it may be private.
 */
/** What is shown before the rest is asked for. */
const FILES = 5;
const SAVING = "save-files";
const HISTORY = "becomes part of the project's history and goes along when the project is shared.";

/** How many files are named in a sentence. */
const NAMED = 3;
/** What to say once one of these acts was done, which leaves nothing else to see. Undefined for every other act. */
export function toldOf(act: AppActName, args: Record<string, unknown>): string | undefined {
  const paths = ((args["files"] ?? []) as FileShown[]).map(({ path }) => path), one = paths.length === 1;
  if (act === SAVING) return one ? `${paths[0]} is saved in the project.` : `${count(paths.length, "file")} are saved in the project.`;
  if (act !== "my-version-back") return undefined;
  if (one) return `Your version of ${paths[0]} is back. It isn't saved yet.`;
  return `Your versions of ${paths.length > NAMED ? count(paths.length, "file") : list(paths)} are back. They aren't saved yet.`;
}

/** `id` is the request they are for. `acting` sends it, so a refusal is said where that one says its own. */
export function SaveFiles({ id, of: { files, more: others }, acting }: { id: string; of: ToSave; acting: Acting }) {
  const { said } = useLive(), [ticked, tick] = useState<ReadonlySet<string>>(new Set());
  const { few, more } = useFew(`save-${id}`, files, FILES);
  if (!files.length || !said.can.includes(SAVING)) return null;
  const only = files.length === 1 && !others ? files[0] : undefined, busy = !!acting.busy;
  const chosen = only ? [only] : files.filter(({ path }) => ticked.has(path));
  const turn = (path: string) => {
    const next = new Set(ticked);
    if (!next.delete(path)) next.add(path);
    tick(next);
  };
  const saves = only ? `Save ${only.path} in the project`
    : chosen.length ? `Save ${count(chosen.length, "file")} in the project` : "Choose what to save";
  return (
    <div className="nx-save-files">
      {only ? null : (
        <ul>
          {few.map(({ path }) => (
            <li key={path}>
              <label>
                <input type="checkbox" checked={ticked.has(path)} disabled={busy} onChange={() => turn(path)} />
                <span>{path}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {more}
      {others ? <p className="nx-dim">{count(others, "more file")} {others === 1 ? "isn't" : "aren't"} listed here.</p> : null}
      <Noted note={`${only ? "It" : "Each of them"} ${HISTORY}`}>
        {(described) => (
          <Button
            small disabled={!chosen.length} {...described} {...(busy ? { "aria-disabled": true } : {})}
            onClick={() => void acting.ask(SAVING, SAVING, { id, files: chosen })}
          >
            {acting.sending === SAVING ? "Saving…" : saves}
          </Button>
        )}
      </Noted>
    </div>
  );
}
