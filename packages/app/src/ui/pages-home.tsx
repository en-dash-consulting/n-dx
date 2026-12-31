import { Link, useNavigate } from "@graview/pages";
import { useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { ActButton, type Hold } from "./act-button.js";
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
  // What needs the person first: a question, then a build that failed, then the ones in line.
  const inLine = shop.pending.filter((r) => r.rank);
  const ideas = [
    ...shop.pending.filter((r) => r.standing === "question"), ...inLine.filter((r) => r.trouble), ...inLine.filter((r) => !r.trouble),
  ];
  /** Requests as they were when their button was pressed, while the act is on its way and until its refusal is dismissed. */
  const [held, setHeld] = useState<ReadonlyMap<string, { r: Req; why: Hold }>>(new Map());
  const hold = (r: Req, why: Hold | undefined) => setHeld((was) => {
    const now = new Map(was);
    if (why) now.set(r.id, { r, why });
    else now.delete(r.id);
    return now;
  });
  const first = ideas.slice(0, 3);
  const moved = [...held.values()].map((h) => h.r).filter((h) => !first.some((r) => r.id === h.id && r.rank));
  /** The heading takes the keyboard from a card that went away with it. Another card's button would build that one on a second press. */
  const heading = useRef<HTMLHeadingElement>(null), dropped = useRef(false);
  useLayoutEffect(() => {
    if (dropped.current) heading.current?.focus();
    dropped.current = false;
  });
  const under = [...shop.inFlight, ...shop.trying], kept = shop.kept.length + shop.more("request");
  const progress = under.length ? under.reduce((n, r) => n + r.progress, 0) / under.length : 0;
  return (
    <div className="nx-board">
      <Column
        kind="ideas" name="Ideas" said="They wait for you." count={shop.pending.length} heading={heading}
        more={<More to="/pending">See all pending work</More>}
      >
        {/* A card that moved on while its button had something to say stays, first, so what it says can be read. */}
        {[...moved, ...first.filter((r) => !moved.some((h) => h.id === r.id))].map((r) => (
          <Idea
            key={r.id} shop={shop} r={r} hold={hold} dropped={dropped}
            dismissible={moved.includes(r) && held.get(r.id)?.why === "refused"}
          />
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

interface ColumnProps {
  kind: Stage;
  name: string;
  said: string;
  count: number;
  progress?: number;
  more?: ReactNode;
  heading?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}
function Column({ kind, name, said, count: n, progress, more, heading, children }: ColumnProps) {
  return (
    <section className={`nx-col ${kind}`} aria-label={name}>
      <header>
        <StageIcon kind={kind} count={n} {...(progress === undefined ? {} : { progress })} size={68} />
        <div><h2 ref={heading} tabIndex={heading ? -1 : undefined}>{name}<em>{n}</em></h2><p>{said}</p></div>
      </header>
      <div className="cards">{children}</div>
      {more ? <footer>{more}</footer> : null}
    </section>
  );
}

interface CardProps { r: Req; said: string; chip?: ReactNode; action?: ReactNode; hot?: boolean; ref?: Ref<HTMLElement> }
function Card({ r, said, chip, action, hot, ref }: CardProps) {
  return (
    <article ref={ref} className={`nx-card ${hot ? "hot" : ""}`}>
      <h3>{r.label}</h3>
      {said ? <p>{said}</p> : null}
      {chip || action ? <div>{chip}{action}</div> : null}
    </article>
  );
}

interface IdeaProps {
  shop: Shop;
  r: Req;
  hold: (r: Req, why: Hold | undefined) => void;
  /** Whether it is here only for its refusal to be read. */
  dismissible: boolean;
  /** Set when the card goes away with the keyboard in it. */
  dropped: RefObject<boolean>;
}
function Idea({ shop, r, hold, dismissible, dropped }: IdeaProps) {
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const drawn = card.current;
    return () => { if (drawn?.contains(document.activeElement)) dropped.current = true; };
  }, [dropped]);
  const dismiss = (e: MouseEvent<HTMLElement>) => {
    const next = e.currentTarget.closest("article")?.nextElementSibling;
    next?.querySelector<HTMLElement>(".nx-btn:not(:disabled)")?.focus();
    hold(r, undefined);
  };
  if (r.standing === "question") {
    const answer = <Go small to={`/ask/${r.id}`}>Answer</Go>;
    return <Card ref={card} r={r} said={r.question ?? ""} chip={<Chip tone="ask">needs an answer</Chip>} action={answer} />;
  }
  const build = (
    <>
      <ActButton
        small act="build-now" args={{ id: r.id }} name={`Build ${r.label}`} busy="Starting…" disabled={shop.stopped}
        onHold={(why) => hold(r, why)}
      >
        Build it
      </ActButton>
      {dismissible ? <Button small look="quiet" aria-label={`Dismiss ${r.label}`} onClick={dismiss}>Dismiss</Button> : null}
    </>
  );
  const chip = r.trouble ? <Chip tone="stop">build failed</Chip> : r.size ? <Chip>{count(r.size, "step")}</Chip> : null;
  return <Card ref={card} r={r} said={r.trouble ?? list(r.done)} chip={chip} action={build} />;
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
