import { useParams } from "@graview/pages";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ActButton } from "./act-button.js";
import { Lines, PartChoice, Said, sendNothing, Title } from "./ask-parts.js";
import { linesOf } from "./asking.js";
import { Discarded } from "./discarded.js";
import { useTab } from "./kept.js";
import { Button, Go, Page, Panel } from "./kit.js";
import { pathOf, useShop, type Ctx, type Req, type Shop } from "./model.js";
import { useSending } from "./on-its-way.js";
import { canSettle, missingIn, type Missing } from "./settle.js";
import { answeredIn, discardUnsent, lacking, piecesUnsent, settled, settling, useUnsent, type BringBack, type Unsent } from "./unsaved.js";

/*
 * WHAT A SAVED REQUEST STILL NEEDS: an answer, a way to know it is finished,
 * a part. One panel for each that is missing, and it goes away once the
 * record has it. One with something typed in it stays until that is discarded,
 * whatever became of the request meanwhile, unless the record has just that. No model is asked anything here.
 */
const PENDING = { label: "Pending work", to: "/pending" };

export function AskAbout({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["id"] ?? "";
  return <Settle key={id} shop={shop} id={id} r={shop.requests.find((x) => x.id === id)} />;
}

interface PanelProps {
  shop: Shop; id: string; unsent: Unsent; keep: (patch: Unsent) => void;
  /** Why it can't be sent anymore, though something is typed. */
  past: string | undefined;
  /** Discards a piece of what is typed. */
  drop: (what: Unsent) => void;
}

function Settle({ shop, id, r }: { shop: Shop; id: string; r: Req | undefined }) {
  const [kept, put] = useUnsent(id, r?.label), sending = useSending(settling(id)), heading = useRef<HTMLSpanElement>(null);
  /** What the record had when something was typed here last. */
  const [over, setOver] = useState<string>(), has = JSON.stringify([r?.question, r?.answer, r?.done, r?.part?.id]);
  const lacks = lacking(kept, r), unsent = sending || over === has ? kept : lacks;
  const keep = (patch: Unsent) => {
    // A panel doesn't go away under somebody whose words come by what the record says.
    setOver(has);
    put(patch);
  };
  const tab = useTab(), [gone, setGone] = useState<BringBack>(), field = useRef<HTMLTextAreaElement>(null);
  /** Where "See the question" leads from an answer to one that isn't open anymore. */
  const there: RefObject<HTMLElement | null> = { get current() { return field.current ?? heading.current; } };
  useHeadingAfter(heading);
  const drop = (what: Unsent) => {
    const back = discardUnsent(id, { ...(unsent.label ? { label: unsent.label } : {}), ...what }, tab);
    // One press brings back all that was discarded on this page.
    setGone(() => () => {
      back();
      gone?.();
      setGone(undefined);
    });
  };
  const discarded = gone ? <Discarded onBack={gone} /> : null;
  const missing = r ? missingIn(shop, r) : [], able = missing.filter((m) => canSettle(shop, m)), theirs = piecesUnsent(unsent);
  if (!r && !theirs.length) {
    const gone = "It may have been removed, or it is an older one that isn't listed.";
    return (
      <Page
        narrow trail={[PENDING, { label: "Not here" }]} title="This request isn't here"
        sub={shop.missing("plan") ? "The plan can't be read right now." : gone} actions={<Go to="/pending">See pending work</Go>}
      >
        {discarded}
      </Page>
    );
  }
  /** One is drawn while it can be sent, while it is on its way, and for as long as something is typed in it. */
  const drawn = (slot: string, open: boolean, typed: boolean) => open || typed || sending?.slot === slot;
  const past = (slot: string, open: boolean, needs: Missing, has: boolean, left: string) =>
    (open || sending?.slot === slot ? undefined : pastOf(shop, r, needs, has, left));
  const isnt = "What you typed isn't in it.";
  /** The record can have an answer without what it was, and then nobody can tell. */
  const answerLeft = (q: string) => (lacks.answers?.[q] === undefined ? "" : r && !r.answer ? "What you typed may not be in it." : isnt);
  const asked = r && able.includes("answer") ? r.question : undefined, all = { shop, id, unsent, keep, drop };
  const questions = [...new Set([...(asked ? [asked] : []), ...answeredIn(unsent)])];
  const finish = able.includes("finish"), part = able.includes("part"), of = (kind: "line" | "part") => theirs.some((p) => p.of === kind);
  const label = r?.label ?? unsent.label ?? "This request";
  // One with a question is settled on this very page, so its own page is the other way to see it.
  const to = r?.standing === "question" ? `/requests/${id}` : r ? pathOf(r) : "/pending";
  return (
    <Page
      narrow trail={[PENDING, { label }]} title={<Title ref={heading}>{label}</Title>} sub={subOf(shop, r, missing, able)}
      actions={<Go look={able.length ? "" : "primary"} to={to}>{r ? "See the request" : "See pending work"}</Go>}
    >
      {r?.said ? <Said said={r.said} /> : null}
      {discarded}
      {questions.map((q) => (
        <AnswerIt
          key={q} {...all} question={q} {...(q === asked ? { field } : { there })}
          past={past(answerSlot(q), q === asked, "answer", r?.question !== q, answerLeft(q))}
        />
      ))}
      {drawn("finish", finish, of("line")) ? (
        <FinishIt {...all} past={past("finish", finish, "finish", !!r?.done.length, lacks.done ? isnt : "")} />
      ) : null}
      {drawn("part", part, of("part")) ? (
        <SortIt {...all} heading={heading} past={past("part", part, "part", !!r?.part, lacks.part ? "What you picked isn't used." : "")} />
      ) : null}
    </Page>
  );
}
const answerSlot = (question: string) => `answer:${question}`;

/** Takes the keyboard to the heading when what had it is gone, and leaves it alone everywhere else. */
function useHeadingAfter(heading: RefObject<HTMLElement | null>): void {
  const had = useRef<Element>(null);
  useEffect(() => {
    const note = (e: FocusEvent) => { had.current = e.target as Element; };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  useLayoutEffect(() => {
    if (!had.current || had.current.isConnected || document.activeElement !== document.body) return;
    had.current = null;
    heading.current?.focus();
  });
}

function subOf(shop: Shop, r: Req | undefined, missing: Missing[], able: Missing[]): string {
  if (!r) return shop.missing("plan") ? "The plan can't be read right now." : "This request isn't here anymore.";
  if (!missing.length) return "Nothing is missing from this request.";
  if (!able.length) return "Something is still missing from this request, and it can't be settled here right now.";
  return able.length === 1 ? "One thing is still missing." : "A few things are still missing. You can settle them in any order.";
}

/** What happened to a panel somebody typed in. `has`: the record has one already. `left`: what that means for what was typed. */
function pastOf(shop: Shop, r: Req | undefined, needs: Missing, has: boolean, left: string): string {
  if (!r && shop.missing("plan")) return "This can't be saved while the plan can't be read. It is kept here.";
  if (!r) return `The request isn't in the list anymore. ${left}`;
  if (has && needs === "answer") {
    // The record shows that this one isn't open anymore, and not what became of it: an answer in it can be to another one.
    const now = r.question ? "Another question is open now." : "This question isn't open anymore.";
    return left ? `${now} What you typed here may not be saved.` : now;
  }
  if (has) return `${needs === "finish" ? "Somebody said this" : "It was put in a part"} in the meantime. ${left}`.trim();
  if (missingIn(shop, r).includes(needs)) return "This can't be saved right now. It is kept here.";
  return `The request has moved on, so this can't be added to it anymore. ${left}`;
}

const Past = ({ said, onDrop }: { said: string | undefined; onDrop: () => void }): ReactNode => (said ? (
  <>
    <p role="status">{said}</p>
    <div className="nx-actions"><Button small onClick={onDrop}>Discard it</Button></div>
  </>
) : null);

interface AnswerProps extends PanelProps {
  question: string;
  /** Its field, when it is the open question. */
  field?: RefObject<HTMLTextAreaElement | null>;
  /** Where the keyboard goes from its refusal, when it isn't. */
  there?: RefObject<HTMLElement | null>;
}
function AnswerIt({ id, unsent, keep, drop, past, question, field, there }: AnswerProps) {
  const name = useId(), entry = settling(id), slot = answerSlot(question), tab = useTab(), locked = useSending(entry)?.slot === slot;
  const text = unsent.answers?.[question] ?? "", answer = text.trim();
  const write = (words: string) => keep({ answers: { ...unsent.answers, [question]: words } });
  return (
    <form className="nx-panel" onSubmit={sendNothing}>
      <h2><label htmlFor={name}>{question}</label></h2>
      <textarea
        id={name} ref={field} className="nx-field" rows={3} readOnly={locked} value={text} onChange={(e) => write(e.target.value)}
      />
      <Past said={past} onDrop={() => drop({ answers: { [question]: text } })} />
      <div className="nx-actions">
        <ActButton
          submit act="agree" args={{ id, question, answer }} look="primary" busy="Saving…" disabled={!answer} offered={!past}
          entry={entry} slot={slot} {...(there ? { place: there } : {})} onDone={() => settled({ id, answer }, tab, question)}
        >
          Answer
        </ActButton>
      </div>
    </form>
  );
}

function FinishIt({ id, unsent, keep, drop, past }: PanelProps) {
  const lines = unsent.done ?? [""], done = linesOf(lines), entry = settling(id), tab = useTab();
  return (
    <Panel title="How will you know it's finished?" sub="Something you can see or try. One line for each.">
      <Lines lines={lines} locked={useSending(entry)?.slot === "finish"} onChange={(next) => keep({ done: next })} />
      <Past said={past} onDrop={() => drop({ done })} />
      <div className="nx-actions">
        <ActButton
          act="agree" args={{ id, done }} look="primary" busy="Saving…" disabled={!done.length} offered={!past}
          entry={entry} slot="finish" onDone={() => settled({ id, done }, tab)}
        >
          Agree on this
        </ActButton>
      </div>
    </Panel>
  );
}

function SortIt({ shop, id, unsent, keep, drop, past, heading }: PanelProps & { heading: RefObject<HTMLSpanElement | null> }) {
  const choice = useRef<HTMLSelectElement>(null), entry = settling(id), tab = useTab(), locked = useSending(entry)?.slot === "part";
  const part = shop.parts.find((p) => p.id === unsent.part)?.id ?? "";
  return (
    <Panel title="Where does it belong?">
      <PartChoice shop={shop} ref={choice} none="Choose a part" part={part} locked={locked} onPick={(next) => keep({ part: next })} />
      <Past said={past} onDrop={() => drop({ part: unsent.part ?? "" })} />
      <div className="nx-actions">
        <ActButton
          act="sort-into" args={{ id, part }} look="primary" busy="Sorting…" disabled={!part} offered={!past}
          entry={entry} slot="part" place={past ? heading : choice} onDone={() => settled({ id, part }, tab)}
        >
          Put it there
        </ActButton>
      </div>
    </Panel>
  );
}
