import { Link, useNavigate } from "@graview/pages";
import { useState, type FormEvent, type ReactNode } from "react";
import { ActButton } from "./act-button.js";
import { Icon } from "./icon.js";
import { Bar, Button, Chip, Go, More } from "./kit.js";
import { useShop, type Ctx, type Req, type Shop } from "./model.js";
import { StageIcon, type Stage } from "./stage-icon.js";
import { ago, count, list, needs, whereOf } from "./words.js";

/** What to ask for, what is waiting for the person, and the work in three columns. */
export function Home({ context }: { context: Ctx }) {
  const shop = useShop(context), waiting = needs(shop), first = waiting[0];
  return (
    <div className="nx-page nx-home">
      <Ask shop={shop} />
      {/* One reason can be behind several gaps, and is said once. */}
      {[...new Set(shop.gaps.map((gap) => gap.said))].map((said) => <p key={said} className="nx-strip" role="note">{said}</p>)}
      {first ? (
        <section className={`nx-strip ${first.tone}`} aria-label="Needs you">
          <span className="nx-eyebrow">Needs you{waiting.length > 1 ? ` · ${waiting.length}` : ""}</span>
          <p><b>{first.title}.</b> {first.body}</p>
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
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (said.trim()) go(`/ask?say=${encodeURIComponent(said.trim())}`);
  };
  return (
    <header className="nx-ask">
      <h1>What do you want to build or change?</h1>
      <form onSubmit={ask}>
        <label className="sr" htmlFor="ask">Describe your request</label>
        <input
          id="ask" value={said} autoComplete="off" placeholder="Say what you want, in your own words"
          onChange={(e) => setSaid(e.target.value)}
        />
        <Button look="primary" type="submit">Ask</Button>
      </form>
    </header>
  );
}

/* ------------------------------------------------------ the three columns */

function Board({ shop }: { shop: Shop }) {
  const ideas = [...shop.pending.filter((r) => r.standing === "question"), ...shop.pending.filter((r) => r.rank)];
  /** Requests as they were when their button was pressed, until the act is done or its refusal is dismissed. */
  const [held, setHeld] = useState<Req[]>([]);
  const hold = (r: Req, on: boolean) => setHeld((was) => [...was.filter((h) => h.id !== r.id), ...(on ? [r] : [])]);
  const first = ideas.slice(0, 3), moved = held.filter((h) => !first.some((r) => r.id === h.id && r.rank));
  const under = [...shop.inFlight, ...shop.trying], kept = shop.kept.length + shop.more("request");
  const progress = under.length ? under.reduce((n, r) => n + r.progress, 0) / under.length : 0;
  return (
    <div className="nx-board">
      <Column
        kind="ideas" name="Ideas" said="They wait for you." count={shop.pending.length}
        more={<More to="/pending">See all pending work</More>}
      >
        {/* A card that moved on while its button had something to say stays, first, so what it says can be read. */}
        {[...moved, ...first.filter((r) => !moved.some((h) => h.id === r.id))].map((r) => (
          <Idea key={r.id} shop={shop} r={r} moved={moved.includes(r)} hold={hold} />
        ))}
        {shop.pending.length || moved.length ? null : (
          <None unread={shop.missing("plan") && "The plan can't be read right now."}>Nothing is waiting.</None>
        )}
      </Column>
      <Column
        kind="building" name="Building" said="It runs on its own." count={under.length} progress={progress}
        more={shop.inFlight.length > 1 ? <More to="/building">See all builds</More> : null}
      >
        {shop.trying.map((r) => (
          <Card
            key={r.id} hot r={r} said={r.trouble ?? "Finished. Try it, then keep it or undo it."}
            chip={<Chip tone="ask">ready to try</Chip>}
            action={<Go small look="primary" to={`/result/${r.id}`}>{r.trouble ? "Look at it" : "Try it"}</Go>}
          />
        ))}
        {shop.inFlight.map((r) => <Build key={r.id} r={r} />)}
        {under.length ? null : <None unread={shop.missing("runs") && "Builds can't be read right now."}>Nothing is being built.</None>}
      </Column>
      <Column
        kind="done" name="Done" said="What you kept." count={kept}
        more={kept > 3 ? <More to="/about/changes">See all {kept}</More> : null}
      >
        {shop.kept.slice(0, 3).map((r) => (
          <Card
            key={r.id} r={r} said={r.keptOn ? `Kept ${ago(r.keptOn, shop.now)}.` : "Kept."} chip={<Chip tone="go">kept</Chip>}
            action={<Go small to={`/result/${r.id}`}>Look</Go>}
          />
        ))}
        {kept ? null : <None unread={shop.missing("plan") && "The plan can't be read right now."}>What you keep lands here.</None>}
      </Column>
    </div>
  );
}

/** An empty column. It says there is nothing only when that could be read. */
const None = ({ unread, children }: { unread: string | false; children: string }) => <p className="nx-empty">{unread || children}</p>;

interface ColumnProps { kind: Stage; name: string; said: string; count: number; progress?: number; more?: ReactNode; children: ReactNode }
function Column({ kind, name, said, count: n, progress, more, children }: ColumnProps) {
  return (
    <section className={`nx-col ${kind}`} aria-label={name}>
      <header>
        <StageIcon kind={kind} count={n} {...(progress === undefined ? {} : { progress })} size={68} />
        <div><h2>{name}<em>{n}</em></h2><p>{said}</p></div>
      </header>
      <div className="cards">{children}</div>
      {more ? <footer>{more}</footer> : null}
    </section>
  );
}

interface CardProps { r: Req; said: string; chip?: ReactNode; action?: ReactNode; hot?: boolean }
function Card({ r, said, chip, action, hot }: CardProps) {
  return (
    <article className={`nx-card ${hot ? "hot" : ""}`}>
      <h3>{r.label}</h3>
      {said ? <p>{said}</p> : null}
      {chip || action ? <div>{chip}{action}</div> : null}
    </article>
  );
}

interface IdeaProps { shop: Shop; r: Req; moved: boolean; hold: (r: Req, on: boolean) => void }
function Idea({ shop, r, moved, hold }: IdeaProps) {
  if (r.standing === "question") {
    const answer = <Go small to={`/ask/${r.id}`}>Answer</Go>;
    return <Card r={r} said={r.question ?? ""} chip={<Chip tone="ask">needs an answer</Chip>} action={answer} />;
  }
  const build = (
    <>
      <ActButton
        small act="build-now" args={{ id: r.id }} name={`Build ${r.label}`} busy="Starting…" disabled={!!shop.stopped}
        onHold={(on) => hold(r, on)}
      >
        Build it
      </ActButton>
      {moved ? <Button small look="quiet" aria-label={`Dismiss ${r.label}`} onClick={() => hold(r, false)}>Dismiss</Button> : null}
    </>
  );
  return <Card r={r} said={list(r.done)} chip={r.size ? <Chip>{count(r.size, "step")}</Chip> : null} action={build} />;
}

/** One build, the same wherever builds are listed. */
function Build({ r }: { r: Req }) {
  const paused = r.standing === "paused", queued = r.standing === "queued";
  return (
    <article className={`nx-build ${paused ? "paused" : ""}`}>
      <div>
        <h3><Link to={`/building/${r.id}`}>{r.label}</Link></h3>
        <span>{r.ai ? <Chip>{r.ai.label}</Chip> : null}<Chip tone={paused ? "stop" : queued ? "" : "go"}>{whereOf(r)}</Chip></span>
      </div>
      <Bar value={r.progress} tone={paused ? "stop" : "go"} label={`${r.label}, finished steps`} />
      <div>
        <span className="nx-dim">{r.now}</span>
        <Link className="nx-more" to={`/building/${r.id}`} aria-label={`Watch ${r.label}`}>Watch<Icon name="right" size={13} /></Link>
      </div>
    </article>
  );
}
