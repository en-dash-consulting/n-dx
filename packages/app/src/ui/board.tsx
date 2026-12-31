import { Link } from "@graview/pages";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { Bar, Button, Chip, More } from "./kit.js";
import { pathOf, type Req, type Shop } from "./model.js";
import { StageIcon, type Stage } from "./stage-icon.js";
import { ago, count, figure, sentence, STANDING, whereOf } from "./words.js";

/*
 * THE WORK IN THREE COLUMNS. A card shows a name, one line about it and what
 * it is, and is never taller than about 160 px: css/home.css cuts the name
 * and the line, and a screen reader still has all of both. The name is the
 * link, and it covers the card.
 */
export function Board({ shop }: { shop: Shop }) {
  const under = [...shop.inFlight, ...shop.trying], older = shop.more("request");
  const progress = under.length ? under.reduce((n, r) => n + r.progress, 0) / under.length : 0;
  return (
    <div className="nx-board">
      <Ideas shop={shop} />
      <Column
        kind="building" name="Building" said="It runs on its own." count={under.length} progress={progress}
        more={shop.inFlight.length > 1 ? <More to="/building">See all builds</More> : null}
      >
        {shop.trying.map((r) => (
          <Card
            key={r.id} hot r={r} chip={<Standing r={r} />}
            said={r.trouble ?? r.done[0] ?? "Finished. Try it, then keep it or undo it."}
          >
            <Look primary>{r.trouble ? "Look at it" : "Try it"}</Look>
          </Card>
        ))}
        {shop.inFlight.map((r) => <Build key={r.id} r={r} />)}
        {under.length ? null : (
          <None unread={shop.missing("runs") && "Builds can't be read right now."}>{`Nothing is being built. ${nextStep(shop)}`}</None>
        )}
      </Column>
      <Column
        kind="done" name="Done" said="What you kept." count={shop.kept.length + older}
        more={(
          <>
            {shop.kept.length > 3 ? <More to="/about/changes">See all {figure(shop.kept.length)}</More> : null}
            {older ? <span className="nx-dim">{count(older, "older one isn't", "older ones aren't")} listed.</span> : null}
          </>
        )}
      >
        {shop.kept.slice(0, 3).map((r) => (
          <Card key={r.id} r={r} said={r.done[0] ?? ""} chip={<Chip tone="go">{r.keptOn ? ago(r.keptOn, shop.now) : "kept"}</Chip>} />
        ))}
        {shop.kept.length || older ? null : (
          <None unread={shop.missing("plan") && "The plan can't be read right now."}>Nothing yet. What you keep lands here.</None>
        )}
      </Column>
    </div>
  );
}

/** What to do about an empty Building column: only what this page has a button for. */
function nextStep(shop: Shop): string {
  const pick = shop.can("build-now") && shop.pending.some((r) => r.rank) ? "pick an idea" : "";
  const ways = [pick, shop.can("read") ? "ask for something new" : ""].filter(Boolean).join(", or ");
  return ways ? sentence(ways[0]!.toUpperCase() + ways.slice(1)) : "A build shows up here while it runs.";
}

/** What needs the person first: a question, then a build that failed, then the ones in line, then the ones that can't start yet. */
function inOrder({ pending }: Shop): Req[] {
  const place = (r: Req) => (r.standing === "question" ? 0 : !r.rank ? 3 : r.trouble ? 1 : 2);
  return [...pending].sort((a, b) => place(a) - place(b));
}

function readyLine({ pending }: Shop): string {
  const ready = pending.filter((r) => r.rank).length;
  if (!pending.length) return "What could be built next.";
  return ready ? `${figure(ready)} ${ready === 1 ? "is" : "are"} ready to build.` : "None is ready to build yet.";
}

function Ideas({ shop }: { shop: Shop }) {
  /** Requests as they were when their button was pressed, while the act is on its way and until its refusal is dismissed. */
  const [held, setHeld] = useState<ReadonlyMap<string, { r: Req; why: Hold }>>(new Map());
  const hold = (r: Req, why: Hold | undefined) => setHeld((was) => {
    const now = new Map(was);
    if (why) now.set(r.id, { r, why });
    else now.delete(r.id);
    return now;
  });
  const first = inOrder(shop).slice(0, 3);
  const moved = [...held.values()].map((h) => h.r).filter((h) => !first.some((r) => r.id === h.id && r.rank));
  /** The heading takes the keyboard from a card that went away with it. Another card's button would build that one on a second press. */
  const heading = useRef<HTMLHeadingElement>(null), dropped = useRef(false);
  useLayoutEffect(() => {
    if (dropped.current) heading.current?.focus();
    dropped.current = false;
  });
  return (
    <Column
      kind="ideas" name="Ideas" said={readyLine(shop)} count={shop.pending.length} heading={heading}
      more={shop.pending.length ? <More to="/pending">See all pending work</More> : null}
    >
      {/* A card that moved on while its button had something to say stays, first, so what it says can be read. */}
      {[...moved, ...first.filter((r) => !moved.some((h) => h.id === r.id))].map((r) => (
        <Idea
          key={r.id} shop={shop} r={r} hold={hold} dropped={dropped}
          dismissible={moved.includes(r) && held.get(r.id)?.why === "refused"}
        />
      ))}
      {shop.pending.length || moved.length ? null : (
        <None unread={shop.missing("plan") && "The plan can't be read right now."}>
          {`Nothing is waiting.${shop.can("save") ? " Ideas you save for later land here." : ""}`}
        </None>
      )}
    </Column>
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
        <div><h2 ref={heading} tabIndex={heading ? -1 : undefined}>{name}<em>{figure(n)}</em></h2><p>{said}</p></div>
      </header>
      <div className="cards">{children}</div>
      {more ? <footer>{more}</footer> : null}
    </section>
  );
}

const Standing = ({ r }: { r: Req }) => <Chip tone={STANDING[r.standing].tone}>{STANDING[r.standing].said}</Chip>;

/** What pressing the card does, drawn as a button. It is no stop of its own, since the name already goes there. */
const Look = ({ children, primary }: { children: string; primary?: boolean }) => (
  <span className={`nx-btn small ${primary ? "primary" : ""}`} aria-hidden="true">{children}</span>
);

interface CardProps { r: Req; said: string; chip?: ReactNode; children?: ReactNode; hot?: boolean; ref?: Ref<HTMLElement> }
function Card({ r, said, chip, children, hot, ref }: CardProps) {
  return (
    <article ref={ref} className={`nx-card ${hot ? "hot" : ""}`}>
      <h3><Link to={pathOf(r)}>{r.label}</Link></h3>
      {said ? <p>{said}</p> : null}
      {chip || children ? <div>{chip}{children}</div> : null}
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
    e.currentTarget.closest("article")?.nextElementSibling?.querySelector<HTMLElement>("h3 a")?.focus();
    hold(r, undefined);
  };
  if (r.standing === "question") {
    return <Card ref={card} r={r} said={r.question ?? ""} chip={<Standing r={r} />}><Look>Answer</Look></Card>;
  }
  const said = r.trouble ?? r.done[0] ?? "";
  if (!r.rank) return <Card ref={card} r={r} said={said} chip={<Standing r={r} />} />;
  const chip = r.trouble ? <Chip tone="stop">build failed</Chip> : r.size ? <Chip>{count(r.size, "step")}</Chip> : null;
  return (
    <Card ref={card} r={r} said={said} chip={chip}>
      <ActButton
        small act="build-now" args={{ id: r.id }} name={`Build it: ${r.label}`} busy="Starting…" disabled={shop.stopped}
        onHold={(why) => hold(r, why)}
      >
        Build it
      </ActButton>
      {dismissible ? <Button small look="quiet" aria-label={`Dismiss ${r.label}`} onClick={dismiss}>Dismiss</Button> : null}
    </Card>
  );
}

/** One build, the same wherever builds are listed. */
function Build({ r }: { r: Req }) {
  const paused = r.standing === "paused", said = r.trouble ?? r.done[0];
  return (
    <article className={`nx-card nx-build ${paused ? "paused" : ""}`}>
      <h3><Link to={pathOf(r)}>{r.label}</Link></h3>
      <span>{r.ai ? <Chip>{r.ai.label}</Chip> : null}<Chip tone={STANDING[r.standing].tone}>{whereOf(r)}</Chip></span>
      <Bar value={r.progress} tone={paused ? "stop" : "go"} label={`${r.label}, finished steps`} />
      {said ? <p>{said}</p> : null}
      <p className="now">{r.now}</p>
    </article>
  );
}
