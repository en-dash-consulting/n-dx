import { Link } from "@graview/pages";
import { useState } from "react";
import { addressOf } from "./asking.js";
import { useWholeTab, type Tab } from "./kept.js";
import { Button, More, Panel } from "./kit.js";
import type { Shop } from "./model.js";
import {
  discard, discardTweak, discardUnsent, isAtRisk, leftBeside, settling, tweaking, tweaksIn, unsavedIn, unsentIn, type BringBack, type Piece,
} from "./unsaved.js";
import { brief, figure } from "./words.js";

/* WHERE SOMEBODY FINDS WHAT THEY TYPED AND DIDN'T SAVE: the list on /ask, and the lines on other pages that lead there. */

interface Row { key: string; to: string; title: string; notes: string[]; drop: () => BringBack }

function noteOf(shop: Shop, { of, text }: Piece): string {
  if (of === "answer") return `Your answer: “${brief(text)}”`;
  if (of === "line") return `Your finish line: “${brief(text)}”`;
  if (of === "tweak") return `Your tweak: “${brief(text)}”`;
  if (of === "words") return `Other words: “${brief(text)}”`;
  if (!text) return "You chose no part.";
  return `The part you chose: ${shop.parts.find((p) => p.id === text)?.label ?? "one that isn't here anymore"}`;
}

function rowsOf(shop: Shop, tab: Tab): Row[] {
  return [
    ...unsavedIn(tab).map(({ key, entry: { typed }, left }) => ({
      key, to: addressOf(typed, tab), title: typed.said, drop: () => discard(key, tab),
      notes: left.filter((p) => p.of !== "words" || p.text !== typed.said).map((p) => noteOf(shop, p)),
    })),
    ...unsentIn(tab, shop.requests).map(({ id, unsent, left }) => ({
      key: settling(id), to: `/ask/${id}`, title: shop.requests.find((r) => r.id === id)?.label ?? unsent.label ?? "A request",
      drop: () => discardUnsent(id, unsent, tab), notes: left.map((p) => noteOf(shop, p)),
    })),
    ...tweaksIn(tab).map(({ id, said, label }) => ({
      key: tweaking(id), to: `/result/${id}`, title: shop.requests.find((r) => r.id === id)?.label ?? label ?? "A request",
      drop: () => discardTweak(id, tab), notes: [noteOf(shop, { of: "tweak", text: said })],
    })),
  ];
}

/** One that was discarded here, with its place in the list. */
interface Gone { row: Row; at: number; back: BringBack }

/**
 * Everything that was typed and is in no saved request, each with the way back to it. One that is discarded stays in its
 * place until the page is left, and its button brings it back.
 */
export function NotSaved({ shop }: { shop: Shop }) {
  const tab = useWholeTab(), [gone, setGone] = useState<Gone[]>([]);
  const rows: (Row & { back?: BringBack })[] = rowsOf(shop, tab).filter(({ key }) => !gone.some((g) => g.row.key === key));
  for (const { row, at, back } of [...gone].sort((a, b) => a.at - b.at)) rows.splice(at, 0, { ...row, back });
  if (!rows.length) return null;
  const press = ({ back, ...row }: Row & { back?: BringBack }, at: number) => {
    if (back) back();
    setGone(back ? gone.filter((g) => g.row.key !== row.key) : [...gone, { row, at, back: row.drop() }]);
  };
  return (
    <Panel title="Not saved yet" sub="You typed this, and it isn't in any request.">
      <ul className="nx-unsaved">
        {rows.map((row, at) => {
          const { key, to, title, notes, back } = row, name = brief(title), action = back ? "Bring it back" : "Discard";
          return (
            <li key={key}>
              <div>
                {back ? <p role="status" className="nx-dim">{`Discarded “${name}”.`}</p> : <Link to={to}>{name}</Link>}
                {back ? null : notes.map((note) => <p key={note} className="nx-dim">{note}</p>)}
              </div>
              <Button small aria-label={`${action}: ${name}`} onClick={() => press(row, at)}>{action}</Button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** One line on Home while something is in that list. */
export function NotSavedLine({ shop }: { shop: Shop }) {
  const tab = useWholeTab(), n = unsavedIn(tab).length + unsentIn(tab, shop.requests).length + tweaksIn(tab).length;
  if (!n) return null;
  const said = n === 1 ? "One thing you typed isn't saved yet." : `${figure(n)} things you typed aren't saved yet.`;
  return <p>{said} <More to="/ask">{n === 1 ? "See it" : "See them"}</More></p>;
}

/** Under a request that was just saved, when something that was typed on the way to it isn't in it. */
export function NotInIt({ id }: { id: string }) {
  if (!leftBeside(id, useWholeTab()).length) return null;
  return <p>Some of what you typed isn't in it. <More to="/ask">See what isn't saved</More></p>;
}

/** Said on every page for as long as it is so. */
export function AtRisk() {
  if (!isAtRisk(useWholeTab())) return null;
  return <p className="nx-at-risk" role="status">This browser can't keep what you typed. A reload would lose it.</p>;
}
