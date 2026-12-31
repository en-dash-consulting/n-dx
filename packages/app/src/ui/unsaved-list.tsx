import { Link } from "@graview/pages";
import { addressOf } from "./asking.js";
import { useWholeTab, type Tab } from "./kept.js";
import { Button, More, Panel } from "./kit.js";
import type { Shop } from "./model.js";
import { isAtRisk, leftBeside, letGo, settling, unsavedIn, unsentIn, type Piece } from "./unsaved.js";
import { brief, figure } from "./words.js";

/* WHERE SOMEBODY FINDS WHAT THEY TYPED AND DIDN'T SAVE: the list on /ask, and the lines on other pages that lead there. */

interface Row { key: string; to: string; title: string; notes: string[]; drop: () => void }

function noteOf(shop: Shop, { of, text }: Piece): string {
  if (of === "answer") return `Your answer: “${brief(text)}”`;
  if (of === "line") return `Your finish line: “${brief(text)}”`;
  if (of === "words") return `Other words: “${brief(text)}”`;
  if (!text) return "You chose no part.";
  return `The part you chose: ${shop.parts.find((p) => p.id === text)?.label ?? "one that isn't here anymore"}`;
}

function rowsOf(shop: Shop, tab: Tab): Row[] {
  return [
    ...unsavedIn(tab).map(({ key, entry: { typed }, left }) => ({
      key, to: addressOf(typed, tab), title: typed.said, drop: () => letGo(key, tab),
      notes: left.filter((p) => p.of !== "words" || p.text !== typed.said).map((p) => noteOf(shop, p)),
    })),
    ...unsentIn(tab).map(({ id, unsent, left }) => ({
      key: settling(id), to: `/ask/${id}`, title: shop.requests.find((r) => r.id === id)?.label ?? unsent.label ?? "A request",
      drop: () => tab.drop(settling(id)), notes: left.map((p) => noteOf(shop, p)),
    })),
  ];
}

/** Everything that was typed and is in no saved request, each with the way back to it. */
export function NotSaved({ shop }: { shop: Shop }) {
  const rows = rowsOf(shop, useWholeTab());
  if (!rows.length) return null;
  return (
    <Panel title="Not saved yet" sub="You typed this, and it isn't in any request.">
      <ul className="nx-unsaved">
        {rows.map(({ key, to, title, notes, drop }) => (
          <li key={key}>
            <div>
              <Link to={to}>{brief(title)}</Link>
              {notes.map((note) => <p key={note} className="nx-dim">{note}</p>)}
            </div>
            <Button small aria-label={`Let go of it: ${brief(title)}`} onClick={drop}>Let go of it</Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** One line on Home while something is in that list. */
export function NotSavedLine() {
  const tab = useWholeTab(), n = unsavedIn(tab).length + unsentIn(tab).length;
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
