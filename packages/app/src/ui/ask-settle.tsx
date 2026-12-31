import { useParams } from "@graview/pages";
import { useId, useRef, type RefObject } from "react";
import { ActButton } from "./act-button.js";
import { Lines, PartChoice, Said, sendNothing, Title, useLock } from "./ask-parts.js";
import { linesOf } from "./asking.js";
import { useKept } from "./kept.js";
import { Go, Page, Panel } from "./kit.js";
import { pathOf, useShop, type Ctx, type Req, type Shop } from "./model.js";
import { canSettle, missingIn, type Missing } from "./settle.js";

/*
 * WHAT A SAVED REQUEST STILL NEEDS: an answer, a way to know it is finished,
 * a part. One panel for each that is missing, and it goes away once the
 * record has it. No model is asked anything here.
 */
const PENDING = { label: "Pending work", to: "/pending" };

/** What was typed here and isn't sent yet. */
interface Unsent { answer: string; done: string[]; part: string }
const NONE: Unsent = { answer: "", done: [""], part: "" };

export function AskAbout({ context }: { context: Ctx }) {
  const shop = useShop(context), id = useParams()["id"], r = shop.requests.find((x) => x.id === id);
  if (r) return <Settle key={r.id} shop={shop} r={r} />;
  const gone = "It may have been removed, or it is an older one that isn't listed.";
  return (
    <Page
      narrow trail={[PENDING, { label: "Not here" }]} title="This request isn't here"
      sub={shop.missing("plan") ? "The plan can't be read right now." : gone} actions={<Go to="/pending">See pending work</Go>}
    />
  );
}

type Keep = (patch: Partial<Unsent>) => void;
/** `settled` is called once the record has it, with what is no longer unsent. */
interface PanelProps { shop: Shop; r: Req; unsent: Unsent; keep: Keep; settled: Keep }

function Settle({ shop, r }: { shop: Shop; r: Req }) {
  const [unsent, keep] = useKept<Unsent>(`settle:${r.id}`, NONE), heading = useRef<HTMLSpanElement>(null);
  const missing = missingIn(shop, r), able = missing.filter((m) => canSettle(shop, m));
  const all: PanelProps = {
    shop, r, unsent, keep,
    settled(patch) {
      keep(patch);
      // The panel with the keyboard in it is gone.
      heading.current?.focus();
    },
  };
  // One with a question is settled on this very page, so its own page is the other way to see it.
  const to = r.standing === "question" ? `/requests/${r.id}` : pathOf(r);
  return (
    <Page
      narrow trail={[PENDING, { label: r.label }]} title={<Title ref={heading}>{r.label}</Title>} sub={subOf(missing, able)}
      actions={<Go look={able.length ? "" : "primary"} to={to}>See the request</Go>}
    >
      {r.said ? <Said said={r.said} /> : null}
      {able.includes("answer") ? <AnswerIt {...all} /> : null}
      {able.includes("finish") ? <FinishIt {...all} /> : null}
      {able.includes("part") ? <SortIt {...all} heading={heading} /> : null}
    </Page>
  );
}

function subOf(missing: Missing[], able: Missing[]): string {
  if (!missing.length) return "Nothing is missing from this request.";
  if (!able.length) return "Something is still missing from this request, and it can't be settled here right now.";
  return able.length === 1 ? "One thing is still missing." : "A few things are still missing. You can settle them in any order.";
}

function AnswerIt({ r, unsent, keep, settled }: PanelProps) {
  const id = useId(), answer = unsent.answer.trim(), lock = useLock(keep);
  return (
    <form className="nx-panel" onSubmit={sendNothing}>
      <h2><label htmlFor={id}>{r.question}</label></h2>
      <textarea id={id} className="nx-field" rows={3} value={unsent.answer} onChange={(e) => lock.keep({ answer: e.target.value })} />
      <div className="nx-actions">
        <ActButton
          submit act="agree" args={{ id: r.id, answer }} look="primary" busy="Saving…" disabled={!answer}
          onHold={lock.onHold} onDone={() => settled({ answer: "" })}
        >
          Answer
        </ActButton>
      </div>
    </form>
  );
}

function FinishIt({ r, unsent, keep, settled }: PanelProps) {
  const done = linesOf(unsent.done), lock = useLock(keep);
  return (
    <Panel title="How will you know it's finished?" sub="Something you can see or try. One line for each.">
      <Lines lines={unsent.done} onChange={(next) => lock.keep({ done: next })} />
      <div className="nx-actions">
        <ActButton
          act="agree" args={{ id: r.id, done }} look="primary" busy="Saving…" disabled={!done.length}
          onHold={lock.onHold} onDone={() => settled({ done: [""] })}
        >
          Agree on this
        </ActButton>
      </div>
    </Panel>
  );
}

function SortIt({ shop, r, unsent, keep, settled }: PanelProps & { heading: RefObject<HTMLSpanElement | null> }) {
  const choice = useRef<HTMLSelectElement>(null), part = shop.parts.find((p) => p.id === unsent.part)?.id ?? "", lock = useLock(keep);
  return (
    <Panel title="Where does it belong?">
      <PartChoice shop={shop} ref={choice} none="Choose a part" part={part} onPick={(next) => lock.keep({ part: next })} />
      <div className="nx-actions">
        <ActButton
          act="sort-into" args={{ id: r.id, part }} look="primary" busy="Sorting…" disabled={!part} place={choice}
          onHold={lock.onHold} onDone={() => settled({ part: "" })}
        >
          Put it there
        </ActButton>
      </div>
    </Panel>
  );
}
