import { useNavigate } from "@graview/pages";
import { useState, type FormEvent } from "react";
import { Board } from "./board.js";
import { Button, Go } from "./kit.js";
import { useShop, type Ctx, type Shop } from "./model.js";
import { needs } from "./needs.js";
import { sentence } from "./words.js";

/** What Home is about. What else could not be read is said where it would be: the sidebar, or a page of its own. */
const HERE = ["plan", "runs"];

/** What to ask for, what is waiting for the person, and the work in three columns. */
export function Home({ context }: { context: Ctx }) {
  const shop = useShop(context), waiting = needs(shop), first = waiting[0];
  /** One reason can be behind both, and is said once. */
  const unread = [...new Set(shop.gaps.filter((gap) => HERE.includes(gap.about)).map((gap) => gap.said))];
  return (
    <div className="nx-page nx-home">
      <Ask shop={shop} />
      {unread.map((said) => <p key={said} className="nx-strip" role="note">{said}</p>)}
      {first ? (
        <section className={`nx-strip ${first.tone}`} aria-label="Needs you">
          <span className="nx-eyebrow">Needs you{waiting.length > 1 ? ` · ${waiting.length}` : ""}</span>
          <p><b>{sentence(first.title)}</b> {first.body}</p>
          <Go look="primary" to={first.to}>{first.action}</Go>
        </section>
      ) : null}
      {shop.project ? <Board shop={shop} /> : null}
    </div>
  );
}

function Ask({ shop }: { shop: Shop }) {
  const [said, setSaid] = useState(""), go = useNavigate();
  if (!shop.can("read")) return <header className="nx-ask"><h1>{shop.project?.label ?? "Your project"}</h1></header>;
  const fresh = !shop.requests.length && !shop.more("request") && !shop.missing("plan");
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (said.trim()) go(`/ask?say=${encodeURIComponent(said.trim())}`);
  };
  return (
    <header className="nx-ask">
      <h1>{fresh ? "What should your first change be?" : "What do you want to build or change?"}</h1>
      <form onSubmit={ask}>
        <label className="sr" htmlFor="ask">Describe your request</label>
        <input
          id="ask" value={said} autoComplete="off" placeholder="Say what you want, in your own words"
          onChange={(e) => setSaid(e.target.value)}
        />
        <Button look="primary" type="submit">Ask</Button>
      </form>
      <p>You see what was understood before anything is built.</p>
    </header>
  );
}
