import { Link } from "@graview/pages";
import type { RefObject } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { useDrops } from "./held.js";
import { useTab } from "./kept.js";
import { againLine, setsAside, stoppedLine } from "./build.js";
import { Button, Chip, Go } from "./kit.js";
import { canBuild, isBarred, isLeft, pathOf, type Req, type Shop } from "./model.js";
import { building, LISTED, useSending } from "./on-its-way.js";
import { lackOf } from "./settle.js";
import { StopButton, useToldOf } from "./stopped.js";
import { PutBack } from "./undo.js";
import { settled, settling, useUnsent } from "./unsaved.js";
import { brief, figure, sentence, standingOf, whyNotInLine } from "./words.js";

/*
 * ONE REQUEST THAT ISN'T BUILT YET: its name, one line about it, and why it
 * can't be built when it can't. Everything else is on its own page, which its
 * name opens.
 */
export interface RowProps {
  shop: Shop;
  r: Req;
  hold: (r: Req, why: Hold | undefined) => void;
  /** Whether it is here only for its refusal to be read. */
  dismissible: boolean;
  /** Set when the row goes away with the keyboard in it. */
  dropped: RefObject<boolean>;
}

export function PendingRow({ shop, r, hold, dismissible, dropped }: RowProps) {
  const row = useDrops(dropped), told = useToldOf(r).left;
  const said = isLeft(r) ? (told ? "" : stoppedLine(r)) : brief(r.question ?? r.trouble ?? r.done[0] ?? "");
  return (
    <article className="nx-pending" ref={row} data-request={r.id}>
      <Number r={r} />
      <div className="said">
        <h3><Link to={pathOf(r)}>{r.label}</Link></h3>
        {said ? <p>{said}</p> : null}
        <Why shop={shop} r={r} />
      </div>
      <div className="nx-actions">
        <StandingChip r={r} offered={shop.can("build-now")} />
        <Act shop={shop} r={r} onHold={(why) => hold(r, why)} />
        {dismissible ? (
          <Button small look="quiet" aria-label={`Dismiss ${r.label}`} onClick={() => hold(r, undefined)}>Dismiss</Button>
        ) : null}
      </div>
    </article>
  );
}

/** Its place in line, for the ones that are ready. */
export const Number = ({ r }: { r: Req }) => (
  <em>{r.rank ? <><span className="sr">Number </span>{figure(r.rank)}</> : null}</em>
);

/** Where it stands. A ready one with a button beside it needs no chip to say so. */
export function StandingChip({ r, offered = false }: { r: Req; offered?: boolean }) {
  const { said, tone } = standingOf(r);
  if (r.trouble && r.standing !== "out") return <Chip tone="stop">build failed</Chip>;
  if (r.standing === "held") return <Chip>{`${r.holder} has this`}</Chip>;
  return r.standing === "ready" && offered ? null : <Chip tone={tone}>{said}</Chip>;
}

/** What stands between it and a build, when the line above doesn't say it. */
function Why({ shop, r }: { shop: Shop; r: Req }) {
  if (r.standing === "sort") {
    // The button beside it settles only the part, so what else is missing is said too.
    const also = r.done.length ? "" : " Nobody has said yet how to tell when it's finished.";
    return <p>It can be built once it is in a part of the project.{also}</p>;
  }
  if (r.standing === "shape") return <p>Nobody has said yet how to tell when it's finished.</p>;
  if (r.standing === "held" && r.trouble) return <p>{sentence(`${r.holder} has this`)}</p>;
  const again = againLine(shop, r);
  if (r.standing === "out" || r.standing === "ready") return again ? <p>{again}</p> : null;
  const first = r.standing === "waiting" && shop.requests.find((x) => x.id === r.after?.id), more = r.waitsFor.length - 1;
  const why = [whyNotInLine(r), again].filter(Boolean).join(" ");
  if (!first) return why ? <p>{why}</p> : null;
  const link = <Link to={pathOf(first)}>{brief(first.label, 100)}</Link>;
  // Such a one still can't be built once the others are kept.
  if (isBarred(r)) return <p>{why} It also waits for {link}{more ? ` and ${figure(more)} more` : ""}.</p>;
  const lead = why ? `${why} It can be built once` : "Starts once";
  return <p>{lead} {link} {more ? `and ${figure(more)} more are` : "is"} kept.</p>;
}

function Act({ shop, r, onHold }: { shop: Shop; r: Req; onHold: (why: Hold | undefined) => void }) {
  if (r.standing === "question") return <Go small to={pathOf(r)}>Answer</Go>;
  if (r.standing === "sort") return <SortInto shop={shop} r={r} onHold={onHold} />;
  if (r.standing === "out") return <PutBack small named shop={shop} r={r} onHold={onHold} />;
  if (r.standing === "shape") {
    const way = lackOf(shop, r)?.way;
    return way ? <Go small to={way.to}>{way.action}</Go> : null;
  }
  return canBuild(r) ? <BuildIt shop={shop} r={r} onHold={onHold} /> : null;
}

/** Builds one from a list. What its last build left in the folder is set aside first, with the button that does that in its place. */
export function BuildIt({ shop, r, onHold }: { shop: Shop; r: Req; onHold: (why: Hold | undefined) => void }) {
  return (
    <>
      <ActButton
        small act="build-now" args={{ id: r.id }} name={`Build it: ${r.label}`} busy="Starting…" disabled={shop.stopped} onHold={onHold}
        entry={building(r.id)} slot={LISTED} offered={!setsAside(r)}
      >
        Build it
      </ActButton>
      <StopButton small named r={r} onHold={onHold} />
    </>
  );
}

function SortInto({ shop, r, onHold }: { shop: Shop; r: Req; onHold: (why: Hold | undefined) => void }) {
  // The same choice as on /ask/<id>, so it is there too, and neither is sent while the other is on its way.
  const [unsent, keep] = useUnsent(r.id, r.label), entry = settling(r.id), locked = useSending(entry)?.slot === "part";
  const part = shop.parts.find((p) => p.id === unsent.part)?.id ?? "", id = `sort-${r.id}`, tab = useTab();
  if (!shop.can("sort-into") || !shop.parts.length) return null;
  return (
    <>
      <label className="sr" htmlFor={id}>{`The part ${r.label} belongs to`}</label>
      <select id={id} className="nx-field" disabled={locked} value={part} onChange={(e) => keep({ part: e.target.value })}>
        <option value="">Choose a part</option>
        {shop.parts.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      <ActButton
        small act="sort-into" args={{ id: r.id, part }} name={`Put it there: ${r.label}`} busy="Sorting…" disabled={!part} onHold={onHold}
        entry={entry} slot="part" onDone={() => settled({ id: r.id, part }, tab)}
      >
        Put it there
      </ActButton>
    </>
  );
}
