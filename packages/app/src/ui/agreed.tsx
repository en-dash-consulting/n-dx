import { useRef } from "react";
import type { AgreedLine } from "../contract.js";
import { Icon } from "./icon.js";
import { Panel, useFew } from "./kit.js";
import type { Req, Shop } from "./model.js";
import { Refused, useAct } from "./refused.js";
import { agreedIn, viewOf } from "./result.js";

/*
 * WHAT WAS AGREED, LINE BY LINE, AND WHO CAN SAY IT IS SO. Only a test that
 * passed ticks a line by itself. Every other line is the person's.
 */

/** What is shown before the rest is asked for. Some requests have over a hundred. */
const LINES = 8;

export function Agreed({ shop, r, gone }: { shop: Shop; r: Req; gone: boolean }) {
  const lines = agreedIn(r).map((line, i) => ({ line, i })), { few, more } = useFew(`agreed-${r.id}`, lines, LINES);
  if (!lines.length) return null;
  const view = viewOf(r), built = view === "trying" || view === "kept", tested = lines.filter(({ line }) => line.by === "test").length;
  const yours = tested ? "Tests check what they can. The rest is yours to look at in your own app."
    : "No passing test is recorded for this, so it is yours to look at in your own app.";
  /** Said under a line, unless the sentence above the list says it of all of them. */
  const who = (line: AgreedLine) => (tested || line.seen || line.by !== "you" ? whoSays(line) : "");
  // The server ticks its own lines, so without any there is nothing it could tick.
  const able = built && !gone && !!r.lines && shop.can("tick");
  return (
    <Panel title="It's done when" {...(built && tested < lines.length ? { sub: yours } : {})}>
      <ul className="nx-agreed">
        {few.map(({ line, i }) => (
          <li key={i}>
            {able && line.by !== "test" ? <Yours id={r.id} line={line} i={i} who={who(line)} /> : (
              <>
                {built && line.by === "test" ? <Icon name="check" size={16} /> : <i aria-hidden="true">·</i>}
                <span>{line.said}{built && who(line) ? <small>{who(line)}</small> : null}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      {more}
    </Panel>
  );
}

const whoSays = ({ by, seen }: AgreedLine) =>
  (by === "test" ? "A test checks this" : seen ? "You checked this" : by === "you" ? "Yours to check" : "Not so yet");

/** A line of the person's own. The box shows what the record says, so it changes once the answer has it. */
function Yours({ id, line, i, who }: { id: string; line: AgreedLine; i: number; who: string }) {
  const box = useRef<HTMLButtonElement>(null), seen = !!line.seen, acting = useAct({ about: [i, line.said, seen], place: box });
  return (
    <>
      <button
        ref={box} type="button" role="checkbox" aria-checked={seen} className="tick" {...(acting.busy ? { "aria-disabled": true } : {})}
        onClick={() => void acting.ask("tick", "tick", { id, line: i, seen: !seen })}
      >
        <i aria-hidden="true">{seen ? <Icon name="check" size={13} /> : null}</i><span>{line.said}</span>
      </button>
      <small role="status">{acting.busy ? "Saving…" : who}</small>
      <Refused acting={acting} />
    </>
  );
}
