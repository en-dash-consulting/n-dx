import { Link, useParams } from "@graview/pages";
import { useState, type ReactNode } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { Icon } from "./icon.js";
import { Chip, Facts, Go, Page, Panel } from "./kit.js";
import { pathOf, useShop, type Ctx, type Req, type Shop } from "./model.js";
import { session, useSession } from "./session.js";
import { ago, count, figure, sentence, STANDING, whereItIs } from "./words.js";

/*
 * A REQUEST'S OWN PAGE: what it is, when it is finished, and what stands
 * between it and a build. It is at Graview's address for the record, so Find
 * opens it too. A field that is missing leaves nothing behind, not even its
 * label.
 */
const PENDING = { label: "Pending work", to: "/pending" };
/** Finish lines shown before the rest is asked for. One real request has 151. */
const FIRST = 3;

export function RequestPage({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["id"], r = shop.requests.find((x) => x.id === id);
  if (!r) {
    const gone = "It may have been removed, or it is an older one that isn't listed.";
    return (
      <Page
        narrow trail={[PENDING, { label: "Not here" }]} title="This request isn't here"
        sub={shop.missing("plan") ? "The plan can't be read right now." : gone} actions={<Go to="/pending">See pending work</Go>}
      />
    );
  }
  return <Request key={r.id} shop={shop} r={r} />;
}

function Request({ shop, r }: { shop: Shop; r: Req }) {
  const { said, tone } = STANDING[r.standing], trouble = r.standing === "out" ? undefined : r.trouble;
  /** Back in line after a build that failed. Anywhere else, trouble doesn't change where it stands. */
  const failed = r.rank && trouble;
  const steps = r.steps.length ? r.steps : (r.plan ?? []).map((label, i) => ({ id: String(i), label, state: "next" }));
  const facts = factsOf(shop, r);
  return (
    <Page
      narrow trail={[PENDING, { label: r.label }]} title={r.label} sub={r.plain}
      chips={<Chip tone={failed ? "stop" : tone}>{failed ? "build failed" : said}</Chip>} actions={<Acts shop={shop} r={r} />}
    >
      {trouble ? <Settle tone="stop" said={trouble}to={pathOf(r)} action="Look at it" /> : null}
      {r.standing === "question" ? <Settle tone="ask" said={r.question!} to={pathOf(r)} action="Answer" /> : null}
      {facts.length ? <Panel><Facts rows={facts} /></Panel> : null}
      {r.done.length ? <FinishLines r={r} /> : null}
      {steps.length ? (
        <Panel title={count(steps.length, "step")}>
          <ol className="nx-lines">
            {steps.map((s, i) => (
              <li key={s.id}>
                {s.state === "done" ? <Icon name="check" size={15} /> : <i aria-hidden="true">{i + 1}</i>}
                <span>{s.label}{s.state === "done" ? <span className="sr">, done</span> : null}</span>
              </li>
            ))}
          </ol>
        </Panel>
      ) : null}
    </Page>
  );
}

const Settle = ({ tone, said, to, action }: { tone: "ask" | "stop"; said: string; to: string; action: string }) => (
  <div className={`nx-strip ${tone}`}><p>{sentence(said)}</p><Go to={to}>{action}</Go></div>
);

/** Only what is recorded, each with its label. */
function factsOf(shop: Shop, r: Req): [string, ReactNode][] {
  const { part, after, holder, rank, keptOn } = r, first = after && shop.requests.find((x) => x.id === after.id);
  const rows: [string, ReactNode][] = [];
  if (part) rows.push(["Changes", <Link to={`/about/${part.id}`}>{part.label}</Link>]);
  if (first) rows.push(["Waits for", <Link to={pathOf(first)}>{first.label}</Link>]);
  if (holder) rows.push(["Who has it", holder]);
  if (rank) rows.push(["Place in line", figure(rank)]);
  if (keptOn) rows.push(["Kept", ago(keptOn, shop.now)]);
  if (r.standing === "kept" && whereItIs(r)) rows.push(["Where it is", whereItIs(r)]);
  return rows;
}

/** The act that fits where it stands. The rest are on the page of its build or its result. */
function Acts({ shop, r }: { shop: Shop; r: Req }) {
  /** Keeps the button while it has something to say, though the request has moved on. */
  const [held, setHeld] = useState<Hold>();
  if (r.rank || held) {
    return (
      <>
        <ActButton act="build-now" args={{ id: r.id }} look="primary" busy="Starting…" disabled={shop.stopped} onHold={setHeld}>
          Build it
        </ActButton>
        {r.rank && r.rank > 1 ? <ActButton act="build-sooner" args={{ id: r.id }} busy="Moving…">Build it sooner</ActButton> : null}
      </>
    );
  }
  if (r.standing === "trying" || r.standing === "kept") return <Go to={pathOf(r)}>See the result</Go>;
  if (shop.inFlight.includes(r)) return <Go to={pathOf(r)}>Watch it</Go>;
  return r.standing === "out" ? <ActButton act="bring-back" args={{ id: r.id }} busy="Putting it back…">Put it back</ActButton> : null;
}

function FinishLines({ r }: { r: Req }) {
  const key = `done-${r.id}`, all = !!useSession().showing[key], more = r.done.length > FIRST;
  return (
    <Panel title="It's finished when">
      <ul className="nx-lines">
        {(all ? r.done : r.done.slice(0, FIRST)).map((line, i) => <li key={i}><i aria-hidden="true">·</i><span>{line}</span></li>)}
      </ul>
      {more ? (
        <button type="button" className="nx-more" aria-expanded={all} onClick={() => session.show(key)}>
          {all ? `Show the first ${FIRST}` : `Show all ${figure(r.done.length)}`}<Icon name={all ? "fold" : "down"} size={13} />
        </button>
      ) : null}
    </Panel>
  );
}
