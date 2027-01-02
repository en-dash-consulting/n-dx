import { useNavigate } from "@graview/pages";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { addressOf, byQuestion, type Answered, type Typed } from "./asking.js";
import { Discarded } from "./discarded.js";
import { Icon } from "./icon.js";
import { Button, isComposing, onEscape } from "./kit.js";
import { useTab } from "./kept.js";
import type { Shop } from "./model.js";
import { goOn, isChanging, withOwn, type Entry } from "./unsaved.js";

/* What the pages for asking are made of. Their looks are in css/ask.css. */

/** The trail and the width of all of them. */
export const NEW = { narrow: true, trail: [{ label: "New request" }] };

export const sendNothing = (e: FormEvent) => e.preventDefault();

/** The field the words are changed in, as far as it isn't kept with the entry. It outlives a change of the page around it. */
export interface Field {
  /** Emptied on the way to other words, and still open. */
  blank?: boolean;
  /** Other words that were typed in it and cancelled. */
  cancelled?: string;
  /** Its words were used, and their page is about to open. */
  used?: boolean;
}
/** What each page of an entry gets. */
export interface StateProps {
  shop: Shop;
  kept: Entry;
  keep: (patch: Partial<Entry>) => void;
  field: Field;
  onField: (field: Field) => void;
  /** Whether something is on its way, so that what was typed can only be read. */
  locked: boolean;
  /** What happened to these words since, said right above them. */
  since?: ReactNode;
}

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

/** Says how tall the decision is to the notices in the corner, which stay above it (css/result.css). */
function sayHeight(bar: HTMLElement) {
  const root = document.documentElement.style, watch = new ResizeObserver(() => root.setProperty("--nx-decide", `${bar.offsetHeight}px`));
  watch.observe(bar);
  return () => {
    watch.disconnect();
    root.removeProperty("--nx-decide");
  };
}

/** The last line of a page, with what can be done about it. Nothing can while the words are `changing`: the new ones would stay behind. */
export const Decide = ({ said, changing, children }: { said?: string; changing?: boolean; children: ReactNode }) => (
  <footer className="nx-decide" ref={sayHeight}>
    {changing ? <p className="nx-dim" role="status">You're still changing your words. Use the new ones or cancel before you go on.</p> : (
      <>{said ? <p className="nx-dim">{said}</p> : null}{children}</>
    )}
  </footer>
);

/** Goes on from an entry to other words or one more answer, and takes along what is theirs in it. */
export function useGoOn(kept: Entry): (to: Typed) => void {
  const tab = useTab(), go = useNavigate();
  return (to) => {
    goOn(kept, to, tab);
    go(addressOf(to, tab));
  };
}

/** More of what was typed than this is shown on a press. */
const MOST = 600;
const Words = ({ children: words }: { children: string }) => {
  const [all, setAll] = useState(false), long = words.length > MOST;
  return (
    <>
      <p>{long && !all ? `${words.slice(0, MOST).replace(/\s+\S*$/, "")}…` : words}</p>
      {long ? (
        <button type="button" className="nx-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : "Show all of it"}
        </button>
      ) : null}
    </>
  );
};
/** The words as they were typed, and each answer under its own question. */
export const Said = ({ said, answers = [], children }: { said: string; answers?: Answered[]; children?: ReactNode }) => (
  <blockquote className="nx-said">
    <span className="nx-eyebrow">You said</span>
    <Words>{said}</Words>
    {byQuestion(answers).map((round, i) => (
      <div key={i}>
        <span className="nx-dim">{round.question || "You added"}</span>
        {round.answers.map((answer, j) => <Words key={j}>{answer}</Words>)}
      </div>
    ))}
    {children}
  </blockquote>
);

/** Whether the field for other words is open. */
export const isEditing = ({ again }: Entry, { blank }: Field) => !!again || !!blank;

/** The words, and a way to say them differently. What is typed there is kept like everything else. */
export const TypedWords = ({ since, ...state }: StateProps) => <>{since}<Changeable {...state} /></>;

function Changeable({ shop, kept, keep, field, onField, locked }: StateProps) {
  const go = useGoOn(kept), id = useId(), opener = useRef<HTMLButtonElement>(null), was = useRef(false);
  const { typed, again = "" } = kept, { cancelled } = field, editing = isEditing(kept, field);
  useEffect(() => {
    if (was.current && !editing) opener.current?.focus();
    was.current = editing;
  }, [editing]);
  /** Closes it. Other words that were typed there can be brought back. */
  const close = () => {
    const other = isChanging(kept) ? again : cancelled;
    onField(other ? { cancelled: other } : {});
    keep({ again: "" });
  };
  const bringBack = () => {
    onField({});
    keep({ again: cancelled! });
  };
  if (!editing) {
    return (
      <>
        <Said {...typed}><Button small ref={opener} disabled={locked} onClick={() => keep({ again: typed.said })}>Change it</Button></Said>
        {cancelled ? <Discarded quiet onBack={bringBack} /> : null}
      </>
    );
  }
  const next = again.trim();
  const say = (e: FormEvent) => {
    e.preventDefault();
    if (!next || locked) return;
    // An answer that isn't sent yet goes along, since it was typed about these words.
    if (next === typed.said) return close();
    onField({ used: true });
    go({ ...withOwn(kept), said: next });
  };
  const type = (words: string) => {
    onField({ ...field, blank: !words });
    keep({ again: words });
  };
  return (
    <form className="nx-said" onSubmit={say} onKeyDown={onEscape(() => { if (!locked) close(); })}>
      <label className="nx-eyebrow" htmlFor={id}>Say it another way</label>
      <textarea
        id={id} className="nx-field" rows={4} autoFocus readOnly={locked} value={again} onChange={(e) => type(e.target.value)}
      />
      <div className="nx-actions">
        <Button small look="primary" type="submit" disabled={!next || locked}>
          {shop.can("read") ? "Read it again" : "Use these words"}
        </Button>
        <Button small disabled={locked} onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}

interface LinesProps {
  lines: string[];
  onChange: (lines: string[]) => void;
  /** They are on their way, so they can only be read. */
  locked: boolean;
}
/** Finish lines that can be changed, added and taken away. There is always one. Enter begins the next. */
export function Lines({ lines, onChange, locked }: LinesProps) {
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
    if (e.key !== "Enter" || isComposing(e)) return;
    e.preventDefault();
    if (!locked) add(at + 1);
  };
  return (
    <>
      <ul className="nx-finish" ref={list}>
        {lines.map((line, i) => (
          <li key={i}>
            <textarea
              className="nx-field" rows={1} aria-label={`Line ${i + 1}`} readOnly={locked} value={line} onKeyDown={onKey(i)}
              onChange={(e) => onChange(lines.map((x, j) => (j === i ? e.target.value : x)))}
            />
            {lines.length > 1 ? (
              <button type="button" className="icon" aria-label={`Take out line ${i + 1}`} disabled={locked} onClick={() => takeOut(i)}>
                <Icon name="close" size={14} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div><Button small disabled={locked} onClick={() => add(lines.length)}><Icon name="plus" size={13} />Add a line</Button></div>
    </>
  );
}

interface PartChoiceProps {
  shop: Shop; none: string; part: string; onPick: (part: string) => void; locked: boolean; ref?: Ref<HTMLSelectElement>;
}
/** `none` is what stands there while no part is chosen. */
export function PartChoice({ shop, none, part, onPick, locked, ref }: PartChoiceProps) {
  const id = useId();
  return (
    <div className="nx-choice">
      <label htmlFor={id}>The part it changes</label>
      <select id={id} ref={ref} className="nx-field" disabled={locked} value={part} onChange={(e) => onPick(e.target.value)}>
        <option value="">{none}</option>
        {shop.parts.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    </div>
  );
}
