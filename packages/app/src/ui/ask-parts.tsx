import { useNavigate } from "@graview/pages";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { addressOf, letGo, reworded, type Read, type Typed } from "./asking.js";
import { Icon } from "./icon.js";
import { Button } from "./kit.js";
import { useTab } from "./kept.js";
import type { Shop } from "./model.js";
import type { Done, Hold } from "./refused.js";

/* What the pages for asking are made of. Their looks are in css/ask.css. */

/** The trail and the width of all of them. */
export const NEW = { narrow: true, trail: [{ label: "New request" }] };

export const sendNothing = (e: FormEvent) => e.preventDefault();

/**
 * The heading of a page that takes another's place at the same address, where Graview moves no focus. It takes the
 * keyboard when what had it is gone, so the next Tab goes on from here and a screen reader says where it is.
 */
export function Title({ children, ref }: { children: ReactNode; ref?: Ref<HTMLSpanElement> }) {
  const own = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (document.activeElement === document.body) own.current?.focus(); }, []);
  const both = (e: HTMLSpanElement | null) => {
    own.current = e;
    if (typeof ref === "function") ref(e);
    else if (ref) ref.current = e;
  };
  return <span className="nx-heading" ref={both} tabIndex={-1}>{children}</span>;
}

/** The last line of a page, with what can be done about it. Nothing can while the words are `changing`: saving would lose the new ones. */
export const Decide = ({ said, changing, children }: { said?: string; changing?: boolean; children: ReactNode }) => (
  <footer className="nx-decide">
    {changing ? <p className="nx-dim" role="status">You're still changing your words. Use the new ones or cancel before you go on.</p> : (
      <>{said ? <p className="nx-dim">{said}</p> : null}{children}</>
    )}
  </footer>
);

/** Changes nothing that was typed while an act is on its way: once it is done, what was typed is let go of. */
export function useLock<Patch>(keep: (patch: Patch) => void) {
  const [held, onHold] = useState<Hold>();
  return { onHold, keep: (patch: Patch) => { if (held !== "sending") keep(patch); } };
}

/** What happens once words were saved, by any button on the way: they are let go of, and the page goes to where they went. */
export function useSaved({ said }: Typed): (done: Done) => void {
  const tab = useTab(), go = useNavigate(), here = useHere();
  return ({ id, args }) => {
    letGo(said, id, tab);
    if (!here.current) return;
    if (args["build"] && id) go(`/building/${id}`, { replace: true });
    else go(id ? `/pending?saved=${encodeURIComponent(id)}` : "/pending", { replace: true });
  };
}

/** Whether the page is still open when a reply comes. */
export function useHere() {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  return here;
}

/** More of what was typed than this is shown on a press. */
const LONG = 600;
const Words = ({ children: words }: { children: string }) => {
  const [all, setAll] = useState(false), long = words.length > LONG;
  return (
    <>
      <p>{long && !all ? `${words.slice(0, LONG).replace(/\s+\S*$/, "")}…` : words}</p>
      {long ? (
        <button type="button" className="nx-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all of it"}
        </button>
      ) : null}
    </>
  );
};
/** The words as they were typed. */
export const Said = ({ said, answer, children }: { said: string; answer?: string | undefined; children?: ReactNode }) => (
  <blockquote className="nx-said">
    <span className="nx-eyebrow">You said</span>
    <Words>{said}</Words>
    {answer ? <><span className="nx-eyebrow">You added</span><Words>{answer}</Words></> : null}
    {children}
  </blockquote>
);

interface TypedWordsProps { shop: Shop; typed: Typed; kept: Read; keep: (patch: Partial<Read>) => void }
/** The words, and a way to say them differently. What is typed there is kept like everything else. */
export function TypedWords({ shop, typed, kept, keep }: TypedWordsProps) {
  const go = useNavigate(), tab = useTab(), id = useId(), opener = useRef<HTMLButtonElement>(null), was = useRef(false);
  const { again } = kept, open = again !== undefined && again !== "";
  const [blank, setBlank] = useState(false), editing = open || blank;
  useEffect(() => {
    if (was.current && !editing) opener.current?.focus();
    was.current = editing;
  }, [editing]);
  const close = () => {
    setBlank(false);
    keep({ again: "" });
  };
  if (!editing) {
    return (
      <Said {...typed}><Button small ref={opener} onClick={() => keep({ again: typed.said })}>Change it</Button></Said>
    );
  }
  const next = (again ?? "").trim();
  const say = (e: FormEvent) => {
    e.preventDefault();
    if (!next) return;
    close();
    if (next === typed.said) return;
    reworded(typed.said, next, tab);
    go(addressOf({ ...typed, said: next }, tab));
  };
  const type = (words: string) => {
    // Emptied on the way to other words: the field stays open.
    setBlank(!words);
    keep({ again: words });
  };
  return (
    <form className="nx-said" onSubmit={say} onKeyDown={(e: KeyboardEvent) => { if (e.key === "Escape") close(); }}>
      <label className="nx-eyebrow" htmlFor={id}>Say it another way</label>
      <textarea id={id} className="nx-field" rows={4} autoFocus value={again ?? ""} onChange={(e) => type(e.target.value)} />
      <div className="nx-actions">
        <Button small look="primary" type="submit" disabled={!next}>{shop.can("read") ? "Read it again" : "Use these words"}</Button>
        <Button small onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}

interface LinesProps {
  lines: string[];
  onChange: (lines: string[]) => void;
}
/** Finish lines that can be changed, added and taken away. There is always one. Enter begins the next. */
export function Lines({ lines, onChange }: LinesProps) {
  const list = useRef<HTMLUListElement>(null), [goTo, setGoTo] = useState<number>();
  useEffect(() => {
    if (goTo === undefined) return;
    list.current?.querySelectorAll("textarea")[goTo]?.focus();
    setGoTo(undefined);
  }, [goTo]);
  const add = (at: number) => {
    onChange([...lines.slice(0, at), "", ...lines.slice(at)]);
    setGoTo(at);
  };
  const takeOut = (at: number) => {
    onChange(lines.filter((_, i) => i !== at));
    setGoTo(Math.max(0, at - 1));
  };
  const onKey = (at: number) => (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    add(at + 1);
  };
  return (
    <>
      <ul className="nx-finish" ref={list}>
        {lines.map((line, i) => (
          <li key={i}>
            <textarea
              className="nx-field" rows={1} aria-label={`Line ${i + 1}`} value={line} onKeyDown={onKey(i)}
              onChange={(e) => onChange(lines.map((x, j) => (j === i ? e.target.value : x)))}
            />
            {lines.length > 1 ? (
              <button type="button" className="icon" aria-label={`Take out line ${i + 1}`} onClick={() => takeOut(i)}>
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div><Button small onClick={() => add(lines.length)}><Icon name="plus" size={13} />Add a line</Button></div>
    </>
  );
}

interface PartChoiceProps { shop: Shop; none: string; part: string; onPick: (part: string) => void; ref?: Ref<HTMLSelectElement> }
/** `none` is what stands there while no part is chosen. */
export function PartChoice({ shop, none, part, onPick, ref }: PartChoiceProps) {
  const id = useId();
  return (
    <div className="nx-choice">
      <label htmlFor={id}>The part it changes</label>
      <select id={id} ref={ref} className="nx-field" value={part} onChange={(e) => onPick(e.target.value)}>
        <option value="">{none}</option>
        {shop.parts.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </div>
  );
}
