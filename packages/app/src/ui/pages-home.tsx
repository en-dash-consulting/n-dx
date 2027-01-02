import { useNavigate } from "@graview/pages";
import { useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { Board } from "./board.js";
import { useTab } from "./kept.js";
import { Button, Go, isComposing } from "./kit.js";
import { useShop, type Ctx, type Shop } from "./model.js";
import { needs } from "./needs.js";
import { Unread } from "./unread.js";
import { NotSavedLine } from "./unsaved-list.js";
import { askNew, useTyping } from "./unsaved.js";
import { NOT_HERE, sentence } from "./words.js";

/**
 * What to ask for, what is waiting for the person, and the work in three columns.
 * It is about the plan and the builds. What else could not be read is said where it would be: the sidebar, or a page of its own.
 */
export function Home({ context }: { context: Ctx }) {
  const shop = useShop(context), waiting = needs(shop), first = waiting[0];
  return (
    <div className="nx-page nx-home">
      <Ask shop={shop} />
      <Unread shop={shop} about={["plan", "runs"]} />
      {first ? (
        <section className={`nx-strip ${first.tone}`} aria-label="Needs you">
          <span className="nx-eyebrow">Needs you{waiting.length > 1 ? ` · ${waiting.length}` : ""}</span>
          <p><b>{sentence(first.title)}</b> {first.body}</p>
          <Go look="primary" to={first.to}>{first.action}</Go>
        </section>
      ) : null}
      {shop.project && !shop.planless ? <Board shop={shop} /> : null}
    </div>
  );
}

/** The most lines it starts with in a browser that can't make it as tall as what is in it. */
const MOST_ROWS = 6;

function Ask({ shop }: { shop: Shop }) {
  const [said, type] = useTyping(), go = useNavigate(), tab = useTab(), able = shop.can("read"), [touched, setTouched] = useState(false);
  // A field with words in it is never taken away, nor one that is being emptied.
  if (!able && !said && !touched) {
    return <header className="nx-ask"><h1>{shop.project?.label ?? "Your project"}</h1><NotSavedLine shop={shop} /></header>;
  }
  const fresh = !shop.requests.length && !shop.more("request") && !shop.missing("plan");
  const ask = (e: SyntheticEvent) => {
    e.preventDefault();
    if (able && said.trim()) go(askNew(said.trim(), tab));
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) ask(e); };
  const write = (words: string) => {
    setTouched(true);
    type(words);
  };
  const cant = shop.planless ? NOT_HERE : "Asking isn't possible right now. What you typed is kept.";
  return (
    <header className="nx-ask">
      <h1>{fresh ? "What should your first change be?" : "What do you want to build or change?"}</h1>
      <form onSubmit={ask}>
        <label className="sr" htmlFor="ask">Describe your request</label>
        <textarea
          id="ask" rows={Math.min(said.split("\n").length, MOST_ROWS)} value={said} autoComplete="off"
          placeholder="Say what you want, in your own words" onKeyDown={onKey} onChange={(e) => write(e.target.value)}
        />
        <Button look="primary" type="submit" disabled={!able}>Ask</Button>
      </form>
      <p>{able ? "You see what was understood before anything is built." : cant}</p>
      <NotSavedLine shop={shop} />
    </header>
  );
}
