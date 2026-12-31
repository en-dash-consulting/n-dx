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
  const view = viewOf(r), built = view === "trying" || view === "kept", yours = built && lines.some(({ line }) => line.by !== "test");
  // The server ticks its own lines, so without any there is nothing it could tick.
  const able = built && !gone && !!r.lines && shop.can("tick");
  return (
    <Panel title="It's done when" {...(yours ? { sub: "Tests check what they can. The rest is yours to look at in your own app." } : {})}>
      <ul className="nx-agreed">
        {few.map(({ line, i }) => (
          <li key={i}>
            {able && line.by !== "test" ? <Yours id={r.id} line={line} i={i} /> : (
              <>
                {built && line.by === "test" ? <Icon name="check" size={16} /> : <i aria-hidden="true">·</i>}
                <span>{line.said}{built ? <small>{whoSays(line)}</small> : null}</span>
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
function Yours({ id, line, i }: { id: string; line: AgreedLine; i: number }) {
  const box = useRef<HTMLButtonElement>(null), seen = !!line.seen, acting = useAct({ about: [i, line.said, seen], place: box });
  return (
    <>
      <button
        ref={box} type="button" role="checkbox" aria-checked={seen} className="tick" {...(acting.busy ? { "aria-disabled": true } : {})}
        onClick={() => void acting.ask("tick", "tick", { id, line: i, seen: !seen })}
      >
        <i aria-hidden="true">{seen ? <Icon name="check" size={13} /> : null}</i><span>{line.said}</span>
      </button>
      <small role="status">{acting.busy ? "Saving…" : whoSays(line)}</small>
      <Refused acting={acting} />
    </>
  );
}
