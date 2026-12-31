import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { AppActs } from "../contract.js";
import { ActButton } from "./act-button.js";
import { Button, Panel } from "./kit.js";
import type { Part, Shop } from "./model.js";

/*
 * PUTTING RIGHT WHAT IS WRITTEN ABOUT THE PROJECT: each line with a way to
 * change it, for the acts this server can do. A line shows its new words when
 * the next answer brings them.
 */
type Field = AppActs["correct-project"]["field"];
const FIELDS: [Field, string][] = [["summary", "What it is"], ["users", "Who uses it"], ["runsOn", "Where it runs"]];

export function Correct({ shop }: { shop: Shop }) {
  return (
    <>
      {shop.can("correct-project") ? (
        <Panel title="The project">
          <div className="nx-correct">
            {FIELDS.map(([field, name]) => <Line key={field} field={field} name={name} value={String(shop.project?.[field] ?? "")} />)}
          </div>
        </Panel>
      ) : null}
      {shop.can("correct-part") || shop.can("add-part") ? (
        <Panel title="Its parts" sub="Every request goes in one of these, so their names should be the ones you would use.">
          <div className="nx-correct">
            {shop.can("correct-part") ? shop.written.map((p) => <PartLine key={p.id} part={p} />) : null}
            {shop.can("add-part") ? <NewPart /> : null}
          </div>
        </Panel>
      ) : null}
    </>
  );
}

/** Whether a line is being changed. The keyboard goes back to the button that opened it. */
function useEditing() {
  const [open, setOpen] = useState(false), opener = useRef<HTMLButtonElement>(null), was = useRef(false);
  useEffect(() => {
    if (was.current && !open) opener.current?.focus();
    was.current = open;
  }, [open]);
  return { open, opener, start: () => setOpen(true), close: () => setOpen(false) };
}
/** The act's own button sends it, and Enter in a field presses that button. */
const sendNothing = (e: FormEvent) => e.preventDefault();
const onEscape = (close: () => void) => (e: KeyboardEvent) => { if (e.key === "Escape") close(); };

function Line({ field, name, value }: { field: Field; name: string; value: string }) {
  const { open, opener, start, close } = useEditing(), [text, setText] = useState(value), id = useId();
  const edit = () => {
    setText(value);
    start();
  };
  if (!open) {
    return (
      <div className="row">
        <b>{name}</b><p>{value || "Not written down yet."}</p>
        <div className="nx-actions">
          <Button small ref={opener} aria-label={`Change ${name.toLowerCase()}`} onClick={edit}>Change</Button>
        </div>
      </div>
    );
  }
  return (
    <form className="row" onSubmit={sendNothing} onKeyDown={onEscape(close)}>
      <label htmlFor={id}>{name}</label>
      <textarea id={id} className="nx-field" autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="nx-actions">
        <ActButton
          small look="primary" submit act="correct-project" args={{ field, said: text.trim() }}
          busy="Saving…" disabled={!text.trim()} onDone={close}
        >
          Save
        </ActButton>
        <Button small onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}

function PartLine({ part }: { part: Part }) {
  const { open, opener, start, close } = useEditing(), { id, label, one = "", leftOut = false } = part;
  if (open) {
    const save: PartFormProps["save"] = (said, looks) => <ActButton act="correct-part" args={{ id, ...said }} {...looks} />;
    return <PartForm label={label} one={one} save={save} onClose={close} />;
  }
  // One button for both ways, so the keyboard keeps its place when the part is left out or put back.
  return (
    <div className={`row ${leftOut ? "gone" : ""}`}>
      <b>{label}</b>
      <p>{leftOut ? "Left out. The code it was read from has not changed." : one}</p>
      <div className="nx-actions">
        {leftOut ? null : <Button key="change" small ref={opener} aria-label={`Change ${label}`} onClick={start}>Change</Button>}
        <ActButton
          key="leave" small act="correct-part" args={{ id, leftOut: !leftOut }} busy={leftOut ? "Putting it back…" : "Leaving it out…"}
          name={leftOut ? `Put it back: ${label}` : `It doesn't have this: ${label}`}
        >
          {leftOut ? "Put it back" : "It doesn't have this"}
        </ActButton>
      </div>
    </div>
  );
}

function NewPart() {
  const { open, opener, start, close } = useEditing();
  if (!open) return <div className="nx-actions"><Button small ref={opener} onClick={start}>Something is missing</Button></div>;
  return <PartForm save={(said, looks) => <ActButton act="add-part" args={said} {...looks} />} onClose={close} />;
}

interface SaveLooks { small: true; submit: true; look: "primary"; busy: string; disabled: boolean; onDone: () => void; children: string }
interface PartFormProps {
  label?: string;
  one?: string;
  save: (said: { label: string; one: string }, looks: SaveLooks) => ReactNode;
  onClose: () => void;
}
function PartForm({ label = "", one = "", save, onClose }: PartFormProps) {
  const [name, setName] = useState(label), [what, setWhat] = useState(one), id = useId();
  const said = { label: name.trim(), one: what.trim() };
  return (
    <form className="row part" onSubmit={sendNothing} onKeyDown={onEscape(onClose)}>
      <div>
        <label htmlFor={`${id}-name`}>What you call it</label>
        <input id={`${id}-name`} className="nx-field" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label htmlFor={`${id}-what`}>What it is for</label>
        <textarea id={`${id}-what`} className="nx-field" rows={2} value={what} onChange={(e) => setWhat(e.target.value)} />
      </div>
      <div className="nx-actions">
        {save(said, {
          small: true, submit: true, look: "primary", busy: "Saving…", children: "Save",
          disabled: !said.label || !said.one, onDone: onClose,
        })}
        <Button small onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
