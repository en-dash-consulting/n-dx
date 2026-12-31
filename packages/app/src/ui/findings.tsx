import { useState, type RefObject } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { Icon } from "./icon.js";
import { Button, Chip, Dot, Facts, More, useFew } from "./kit.js";
import { pathOf, type CodeGroup, type Finding, type Shop } from "./model.js";
import { session, useSession } from "./session.js";
import { count, list, sentence } from "./words.js";

/*
 * WHAT IS WORTH FIXING, beside the map: all of it, or what is in the group
 * that was picked. Ten findings of a real project have the same advice, so
 * what to do is said on a press and not ten times over.
 */
const AT_FIRST = 5, MOST_PLACES = 3;

interface FindingsProps {
  shop: Shop;
  picked?: CodeGroup;
  /** Where the keyboard goes when what is listed changes. */
  heading: RefObject<HTMLHeadingElement | null>;
  /** Picks a group, or none. */
  onPick: (id?: string) => void;
}
export function Findings({ shop, picked, heading, onPick }: FindingsProps) {
  const found = picked ? picked.findings : shop.findings;
  const { few, more } = useFew(`findings-${picked?.id ?? "all"}`, found, AT_FIRST);
  const left = shop.more("finding"), here = picked ? " here" : "";
  const none = left ? `Nothing${here} is listed, but some of what was found is left out.` : `Nothing worth fixing was found${here}.`;
  return (
    <section className="nx-panel nx-findings" aria-labelledby="findings-title">
      <header className="nx-panel-head">
        <h2 id="findings-title" ref={heading} tabIndex={-1}>{picked ? picked.label : "What was found"}</h2>
        {picked ? <Button small look="quiet" onClick={() => onPick()}>Show all the code</Button> : null}
      </header>
      {picked ? <AboutGroup g={picked} /> : null}
      {shop.stopped && shop.can("fix-finding") && few.length ? (
        <p className="nx-dim">New builds wait until the week starts again.</p>
      ) : null}
      {few.length ? (
        <ul>
          {few.map((f) => (
            <Row key={f.id} shop={shop} f={f} {...(picked ? { inside: picked.id } : {})} onPick={onPick} heading={heading} />
          ))}
        </ul>
      ) : <p className="nx-dim">{none}</p>}
      {more}
    </section>
  );
}

function AboutGroup({ g }: { g: CodeGroup }) {
  const names = (of: { label: string }[]) => list(of.map((x) => x.label)) || "Nothing on this map";
  return (
    <>
      <p className="nx-dim">{g.one ?? `${count(g.files, "file")}.`}</p>
      <Facts rows={[["Relies on", names(g.relies)], ["Relied on by", names(g.reliedOn)]]} />
    </>
  );
}

interface RowProps extends Pick<FindingsProps, "shop" | "onPick" | "heading"> {
  f: Finding;
  /** The group it is listed under, which needs no saying. */
  inside?: string;
}
function Row({ shop, f, inside, onPick, heading }: RowProps) {
  const key = `fix-${f.id}`, open = !!useSession().showing[key], [held, hold] = useState<Hold>();
  const request = shop.requests.find((r) => r.id === f.request?.id), places = f.where.filter((w) => w.id !== inside);
  /** Its buttons are gone once it is settled, so the keyboard goes to the top of the list, which stays where it is. */
  const settled = () => heading.current?.focus({ preventScroll: true });
  return (
    <li className={`nx-finding ${f.state}`}>
      <Dot tone={f.state === "fine" ? "off" : f.weight === "serious" ? "stop" : "ask"} />
      <div>
        <h3>{f.label}{f.weight === "serious" ? <> <Chip tone="stop">serious</Chip></> : null}</h3>
        {f.why ? <p>{sentence(f.why)}</p> : null}
        {places.length ? <Places all={places} also={!!inside} onPick={onPick} /> : null}
        {f.fix ? (
          <button
            type="button" className="nx-more" aria-expanded={open} aria-label={`What to do: ${f.label}`} onClick={() => session.show(key)}
          >
            What to do<Icon name={open ? "fold" : "down"} size={13} />
          </button>
        ) : null}
        {f.fix && open ? <p className="fix">{sentence(f.fix)}</p> : null}
        <div className="nx-actions">
          {f.state === "fixing" ? <Chip tone="go">being fixed</Chip> : f.state === "fine" ? <Chip>marked as fine</Chip> : null}
          {f.state === "fixing" && request ? <More to={pathOf(request)}>Watch</More> : null}
          {f.state === "open" || held ? (
            <>
              <ActButton
                small act="fix-finding" args={{ id: f.id }} name={`Fix it: ${f.label}`} busy="Starting…" disabled={shop.stopped}
                onHold={hold} onDone={settled}
              >
                Fix it
              </ActButton>
              <ActButton
                small look="quiet" act="mark-fine" args={{ id: f.id }} name={`It's fine: ${f.label}`} busy="Marking it…"
                onHold={hold} onDone={settled}
              >
                It's fine
              </ActButton>
            </>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** Where it was found, by the names on the map. Pressing one picks that group. */
function Places({ all, also, onPick }: { all: Finding["where"]; also: boolean; onPick: (id: string) => void }) {
  const more = all.length - MOST_PLACES;
  return (
    <p className="places">
      {also ? "Also in" : "In"}
      {all.slice(0, MOST_PLACES).map((w) => <button key={w.id} type="button" onClick={() => onPick(w.id)}>{w.label}</button>)}
      {more > 0 ? `and ${count(more, "more group")}` : null}
    </p>
  );
}
