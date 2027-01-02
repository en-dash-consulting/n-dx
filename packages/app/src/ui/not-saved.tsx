import { useRef } from "react";
import { Panel } from "./kit.js";
import type { Req } from "./model.js";
import { building, useStanding } from "./on-its-way.js";
import { Refused, useAct } from "./refused.js";
import { SaveFiles } from "./save-files.js";

/*
 * THE UNSAVED FILES A BUILD THAT STOPPED IS ABOUT, on the pages of the request.
 * The server says which they are and what is on record about them. Once they
 * are saved, what the build had done is set aside, and then it is built again.
 */
const SLOT = "save-files";
export function NotSaved({ r }: { r: Req }) {
  const entry = building(r.id), { sending, refused } = useStanding(entry), panel = useRef<HTMLDivElement>(null);
  // About the request alone: a file that changed meanwhile must not take away the words that say so.
  const acting = useAct({ about: { id: r.id }, entry, slot: SLOT, place: panel });
  /** Why a build didn't start lists them already, with the same button. */
  const listed = Object.values(refused).some((x) => x?.refusal.canSave);
  const offer = r.toSave && !listed && !acting.refused ? r.toSave : undefined;
  if (!offer && !acting.refused && sending?.slot !== SLOT) {
    // Everything is saved, and only that is said. It is a panel of its own, so the keyboard leaves with the one that had the button.
    return acting.told ? <Panel key="told"><Refused acting={acting} /></Panel> : null;
  }
  return (
    <Panel key="files" title="Not saved yet">
      <div className="nx-not-saved" ref={panel} tabIndex={-1}>
        {acting.told ? <Refused acting={acting} /> : null}
        {offer?.said ? <p>{offer.said}</p> : null}
        {offer ? <SaveFiles id={r.id} of={offer} acting={acting} /> : null}
        {acting.told ? null : <Refused acting={acting} />}
      </div>
    </Panel>
  );
}
