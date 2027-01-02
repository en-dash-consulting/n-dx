import { useEffect, useId, useRef, useState } from "react";
import { ActButton, type Hold } from "./act-button.js";
import { againLine, leftBy, setsAside } from "./build.js";
import { Button, Go, onEscape, type Look } from "./kit.js";
import { pathOf, type Req, type Shop } from "./model.js";
import { building, type Done } from "./on-its-way.js";
import { sayTook, session, useSession } from "./session.js";
import { StopButton, useToldOf } from "./stopped.js";
import { NO_PLAN } from "./tweak.js";
import { list, sentence } from "./words.js";

/*
 * TAKING SOMETHING OUT, AND PUTTING IT BACK. A result nobody kept is undone at
 * once. Something that was kept is asked about first, right where Undo was
 * pressed. What was undone or stopped is said in the corner, with the way back,
 * and stays there until it is answered.
 */
const quoted = (r: { label: string }) => `“${r.label}”`;

/** Lets go of this message, and not of a newer one about the same request. */
const drop = (n: number) => session.set(({ took }) => ({ took: took.filter((x) => x.n !== n) }));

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
      act="put-back" args={{ id: r.id }} busy="Undoing…" disabled={disabled} onHold={hold}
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
  /** Set where it is drawn over a page that can have it too, so each says its own refusals. */
  corner?: boolean;
  onHold?: (why: Hold | undefined) => void; onDone?: (done: Done) => void;
}
/**
 * Brings back what was set aside: a result or a kept change as it was, and a build that was stopped from where it was.
 * What that build had done can still be in the folder, and then setting it aside comes first.
 */
export function PutBack({ shop, r, named, corner, onDone, ...rest }: PutBackProps) {
  /** What it was is no longer in the record once it is back. */
  const was = useRef(r.outWas);
  if (r.standing === "out") was.current = r.outWas;
  if (r.elsewhere) return null;
  const carries = was.current === "building", said = carries ? "Carry on" : "Put it back", act = carries ? "carry-on" : "bring-back";
  const slotOf = (name: string) => (corner ? `corner ${name}` : name);
  return (
    <>
      {carries ? <StopButton r={r} named={named} slot={slotOf("stop-build")} {...rest} /> : null}
      <ActButton
        act={act} args={{ id: r.id }} busy={carries ? "Starting…" : "Putting it back…"} entry={building(r.id)} slot={slotOf(act)}
        disabled={carries && shop.stopped} offered={r.standing === "out" && !setsAside(r)}
        {...(named ? { name: `${said}: ${r.label}` } : {})} {...(onDone ? { onDone } : {})} {...rest}
      >
        {said}
      </ActButton>
    </>
  );
}

/** Whether Carry on is there and can't be pressed, since it starts a build and none may start. */
export const waitsForPlan = (shop: Shop, r: Req) =>
  shop.stopped && r.standing === "out" && r.outWas === "building" && !r.elsewhere && !setsAside(r) && shop.can("carry-on");

/** What the message says, all of it from the record as it is now. `told`: a refusal says already what is in the folder. */
function saidOf(shop: Shop, r: Req, told: boolean): { title: string; body: string } {
  const name = quoted(r), project = shop.project?.label ?? "Your project", does = r.adds.map((a) => a.label);
  if (r.standing !== "out") {
    const starts = `${r.steps.length ? "The unfinished step" : "It"} starts again from the beginning.`;
    return shop.inFlight.includes(r) ? { title: `${name} carries on`, body: starts }
      : { title: `${name} is back`, body: "It is exactly as it was." };
  }
  if (r.outWas === "building") {
    return { title: `${name} was stopped`, body: `${told ? "" : leftBy(r)} ${againLine(shop, r)}`.trim() };
  }
  if (r.outWas !== "kept") return { title: `${name} was undone`, body: "The result is set aside, not thrown away." };
  const without = does.length ? `${project} no longer does this: ${sentence(list(does))} ` : "";
  return { title: `${name} was taken out`, body: `${without}It is set aside, not thrown away.` };
}

const isTyping = () => !!document.activeElement?.closest("input, textarea, select, [contenteditable]");
const answer = (n: number) => {
  drop(n);
  // The button that was pressed goes away with the message.
  document.querySelector<HTMLElement>("main")?.focus();
};

/** The messages in the corner, one for each thing that was done. */
export function Took({ shop }: { shop: Shop }) {
  return useSession().took.map(({ id, n, back = false }) => {
    const r = shop.requests.find((x) => x.id === id);
    return r ? <Message key={n} n={n} shop={shop} r={r} back={back} /> : null;
  });
}

/** It goes by itself only when the records no longer show what it says. */
function Message({ n, shop, r, back }: { n: number; shop: Shop; r: Req; back: boolean }) {
  const told = useToldOf(r).left, box = useRef<HTMLElement>(null), [held, hold] = useState<Hold>();
  const out = r.standing === "out", over = back ? out : !out && !held;
  useEffect(() => { if (over) drop(n); }, [over]);
  // What was pressed is gone from the page, so the keyboard goes on from here.
  useEffect(() => { if (!isTyping()) box.current?.focus(); }, []);
  if (over) return null;
  const { title, body } = saidOf(shop, r, told);
  /** A way on that was pressed can have been another act, about another request. That one is said by itself. */
  const isBack = ({ act, args }: Done) => {
    if ((act === "carry-on" || act === "bring-back") && args["id"] === r.id) sayTook(r.id, true);
  };
  return (
    <article ref={box} tabIndex={-1} className="took" aria-label={title}>
      <b>{title}</b>
      {body ? <p>{body}</p> : null}
      {!back && waitsForPlan(shop, r) ? <p>{NO_PLAN}</p> : null}
      <div className="nx-actions">
        {back ? <Go small to={pathOf(r)}>{shop.inFlight.includes(r) ? "Watch it" : "Look at it"}</Go> : (
          <PutBack corner small look="primary" shop={shop} r={r} onHold={hold} onDone={isBack} />
        )}
        <Button small look="quiet" onClick={() => answer(n)}>{out && r.outWas !== "building" ? "Leave it out" : "OK"}</Button>
      </div>
    </article>
  );
}
