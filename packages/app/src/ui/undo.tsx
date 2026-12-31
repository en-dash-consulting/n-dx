import { useEffect, useId, useRef, useState } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { againLine, asideOf } from "./build.js";
import { Button, Go, onEscape, type Look } from "./kit.js";
import { pathOf, type Req, type Shop } from "./model.js";
import { session, useSession, type Session } from "./session.js";
import { NO_PLAN } from "./tweak.js";
import { list, sentence } from "./words.js";

/*
 * TAKING SOMETHING OUT, AND PUTTING IT BACK. A result nobody kept is undone at
 * once. Something that was kept is asked about first, right where Undo was
 * pressed. What was undone or stopped is said in the corner, with the way back,
 * and stays there until it is answered.
 */
const quoted = (r: { label: string }) => `“${r.label}”`;

/** One message for each request, which says what was done to it last. The others stay. */
const say = (one: Session["took"][number]) => session.set(({ took }) => ({ took: [...took.filter((x) => x.id !== one.id), one] }));
/** Lets go of this message, and not of a newer one about the same request. */
const drop = (id: string, back: boolean) => session.set(({ took }) => ({ took: took.filter((x) => x.id !== id || !!x.back !== back) }));
/** Says in the corner that this was undone or stopped. For an act's `onDone`, which comes once the records show it. */
export const tookOut = (id: string) => say({ id });

interface UndoProps {
  shop: Shop; r: Req; disabled: boolean; onHold: (why: Hold | undefined) => void;
  /** Told while the question is there, since it is the only thing to answer then. */
  onAsk: (asking: boolean) => void;
}
export function Undo({ shop, r, disabled, onHold, onAsk }: UndoProps) {
  const [asking, setAsking] = useState(false), button = useRef<HTMLButtonElement>(null), left = useRef(false);
  /** Why the button that undoes at once stays, though the result was kept since it was pressed. */
  const [held, setHeld] = useState<Hold>();
  useEffect(() => {
    if (left.current) button.current?.focus();
    left.current = false;
    onAsk(asking);
    return () => onAsk(false);
  }, [asking]);
  if (asking) {
    const leave = () => {
      left.current = true;
      setAsking(false);
      onHold(undefined);
    };
    return <Sure shop={shop} r={r} onHold={onHold} onLeave={leave} />;
  }
  if (r.standing === "kept" && !held) {
    return shop.can("put-back") ? <Button ref={button} disabled={disabled} onClick={() => setAsking(true)}>Undo</Button> : null;
  }
  const hold = (why: Hold | undefined) => {
    setHeld(why);
    onHold(why);
  };
  return (
    <ActButton
      act="put-back" args={{ id: r.id }} busy="Undoing…" disabled={disabled} onHold={hold} onDone={() => tookOut(r.id)}
      offered={r.standing === "trying" || (r.standing === "kept" && held === "sending")}
    >
      Undo
    </ActButton>
  );
}

/** The question, in the place of Undo. The answer that changes nothing has the keyboard. */
function Sure({ shop, r, onHold, onLeave }: Omit<UndoProps, "disabled" | "onAsk"> & { onLeave: () => void }) {
  const stay = useRef<HTMLButtonElement>(null), about = useId(), [sending, setSending] = useState(false);
  useEffect(() => stay.current?.focus(), []);
  const hold = (why: Hold | undefined) => {
    setSending(why === "sending");
    onHold(why);
  };
  const does = r.adds.map((a) => a.label), name = shop.project?.label ?? "your project";
  const comes = does.length ? `This comes out of ${name}: ${sentence(list(does))}` : `This puts ${name} back to how it was without it.`;
  return (
    <div
      className="nx-sure" role="group" aria-label={`Take ${quoted(r)} out?`} aria-describedby={about}
      onKeyDown={onEscape(() => { if (!sending) onLeave(); })}
    >
      <b>Take {quoted(r)} out?</b>
      <p id={about}>{comes} You can put it back later.</p>
      <div className="nx-actions">
        <Button ref={stay} look="primary" disabled={sending} onClick={onLeave}>{r.standing === "kept" ? "Leave it in" : "Close"}</Button>
        <ActButton
          act="put-back" args={{ id: r.id }} busy="Taking it out…" offered={r.standing === "kept"} place={stay} onHold={hold}
          onDone={() => tookOut(r.id)}
        >
          Take it out
        </ActButton>
      </div>
    </div>
  );
}

interface PutBackProps {
  shop: Shop; r: Req; look?: Look; small?: boolean;
  /** Whether to say in its name which request it is, for a list of them. */
  named?: boolean;
  disabled?: boolean; onHold?: (why: Hold | undefined) => void; onDone?: () => void;
}
/** Brings back what was set aside: a result or a kept change as it was, and a build that was stopped from where it was. */
export function PutBack({ shop, r, named, disabled, ...rest }: PutBackProps) {
  /** What it was is no longer in the record once it is back. */
  const was = useRef(r.outWas);
  if (r.standing === "out") was.current = r.outWas;
  if (r.elsewhere) return null;
  const carries = was.current === "building", said = carries ? "Carry on" : "Put it back";
  return (
    <ActButton
      act={carries ? "carry-on" : "bring-back"} args={{ id: r.id }} busy={carries ? "Starting…" : "Putting it back…"}
      disabled={disabled || (carries && shop.stopped)} offered={r.standing === "out"}
      {...(named ? { name: `${said}: ${r.label}` } : {})} {...rest}
    >
      {said}
    </ActButton>
  );
}

/** Whether Carry on is there and can't be pressed, since it starts a build and none may start. */
export const waitsForPlan = (shop: Shop, r: Req) =>
  shop.stopped && r.standing === "out" && r.outWas === "building" && !r.elsewhere && shop.can("carry-on");

/** What the message says, all of it from the record as it is now. */
function saidOf(shop: Shop, r: Req): { title: string; body: string } {
  const name = quoted(r), project = shop.project?.label ?? "Your project", does = r.adds.map((a) => a.label);
  if (r.standing !== "out") {
    const starts = `${r.steps.length ? "The unfinished step" : "It"} starts again from the beginning.`;
    return shop.inFlight.includes(r) ? { title: `${name} carries on`, body: starts }
      : { title: `${name} is back`, body: "It is exactly as it was." };
  }
  if (r.outWas === "building") {
    return { title: `${name} was stopped`, body: `${asideOf(r)} ${againLine(shop, r)}`.trim() };
  }
  if (r.outWas !== "kept") return { title: `${name} was undone`, body: "The result is set aside, not thrown away." };
  const without = does.length ? `${project} no longer does this: ${sentence(list(does))} ` : "";
  return { title: `${name} was taken out`, body: `${without}It is set aside, not thrown away.` };
}

const isTyping = () => !!document.activeElement?.closest("input, textarea, select, [contenteditable]");
const answer = (id: string, back: boolean) => {
  drop(id, back);
  // The button that was pressed goes away with the message.
  document.querySelector<HTMLElement>("main")?.focus();
};

/** The messages in the corner, one for each thing that was done. */
export function Took({ shop }: { shop: Shop }) {
  return useSession().took.map(({ id, back = false }) => {
    const r = shop.requests.find((x) => x.id === id);
    return r ? <Message key={`${id} ${back}`} shop={shop} r={r} back={back} /> : null;
  });
}

/** It goes by itself only when the records no longer show what it says. */
function Message({ shop, r, back }: { shop: Shop; r: Req; back: boolean }) {
  const box = useRef<HTMLElement>(null), [held, hold] = useState<Hold>(), out = r.standing === "out", over = back ? out : !out && !held;
  useEffect(() => { if (over) drop(r.id, back); }, [over]);
  // What was pressed is gone from the page, so the keyboard goes on from here.
  useEffect(() => { if (!isTyping()) box.current?.focus(); }, []);
  if (over) return null;
  const { title, body } = saidOf(shop, r);
  return (
    <article ref={box} tabIndex={-1} className="took" aria-label={title}>
      <b>{title}</b>
      <p>{body}</p>
      {!back && waitsForPlan(shop, r) ? <p>{NO_PLAN}</p> : null}
      <div className="nx-actions">
        {back ? <Go small to={pathOf(r)}>{shop.inFlight.includes(r) ? "Watch it" : "Look at it"}</Go> : (
          <PutBack small look="primary" shop={shop} r={r} onHold={hold} onDone={() => say({ id: r.id, back: true })} />
        )}
        <Button small look="quiet" onClick={() => answer(r.id, back)}>{out && r.outWas !== "building" ? "Leave it out" : "OK"}</Button>
      </div>
    </article>
  );
}
