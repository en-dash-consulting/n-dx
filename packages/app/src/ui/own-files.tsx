import { useRef } from "react";
import { ActButton } from "./act-button.js";
import { saysOwn } from "./build.js";
import { Panel, useFew } from "./kit.js";
import type { Req, Shop } from "./model.js";
import { building, useStanding } from "./on-its-way.js";
import { sentence } from "./words.js";

/*
 * THE PERSON'S OWN FILES THAT A BUILD CHANGED, on every page of the request.
 * n-dx holds a copy of each as it was, until they are put back or said to be
 * fine. It is about these files alone: nothing is wrong with the result.
 */
/** What is shown before the rest is asked for. */
const FILES = 5;
const WAYS = [
  {
    act: "files-back", busy: "Putting them back…", said: "Put them back as they were", one: "Put it back as it was",
    note: "What you changed in them yourself since the build began goes out of the folder too. "
      + "n-dx keeps that version as well, on this computer.",
  },
  {
    act: "files-fine", busy: "Letting go of the copy…", said: "They are fine as they are", one: "It is fine as it is",
    note: "n-dx lets go of its copy then.",
  },
] as const;

/** `gone`: the request left the list, and this is what it was last. */
export function OwnFiles({ shop, r, gone = false }: { shop: Shop; r: Req; gone?: boolean }) {
  const { sending, refused } = useStanding(building(r.id)), files = r.filesKept ?? [], last = useRef(files.length);
  const { few, more } = useFew(`own-${r.id}`, files, FILES);
  // How many there were, for a button that is still on its way when the record has let go of them.
  if (files.length) last.current = files.length;
  /** What was pressed stays while it has something to say, though the files are gone from the record. */
  const says = WAYS.some(({ act }) => sending?.slot === act || (!!refused[act] && !refused[act].refusal.unanswered));
  if (!saysOwn(r) && !says) return null;
  const builds = shop.inFlight.some((x) => x.id === r.id), settles = files.length > 0 && !builds && !gone;
  return (
    <Panel title="Your own files">
      {saysOwn(r) && r.troubleWhy ? <p>{sentence(r.troubleWhy)}</p> : null}
      {files.length ? (
        <ul className="nx-lines">{few.map((file, i) => <li key={i}><i aria-hidden="true">·</i><span>{file}</span></li>)}</ul>
      ) : null}
      {more}
      {files.length && builds ? <p className="nx-dim">You can settle this when the build has ended.</p> : null}
      {files.length || says ? (
        <div className="nx-actions">
          {WAYS.map(({ act, busy, said, one, note }) => (
            <ActButton
              key={act} act={act} args={{ id: r.id }} busy={busy} note={note} entry={building(r.id)} slot={act}
              offered={settles || (sending?.slot === act && sending.from === act)}
            >
              {last.current === 1 ? one : said}
            </ActButton>
          ))}
        </div>
      ) : null}
    </Panel>
  );
}
