import { Link } from "@graview/pages";
import { useId, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./icon.js";
import { session, useSession } from "./session.js";
import { figure } from "./words.js";

/* The parts every page is made of. Their looks are in css/parts.css. */

export type Tone = "" | "go" | "ask" | "stop";
export type Look = "" | "primary" | "quiet";

/** Whether a key belongs to the composing of a letter. Safari ends that before the key that ended it, which then only has this code. */
export const isComposing = ({ nativeEvent: { isComposing: composing, keyCode } }: KeyboardEvent) => composing || keyCode === 229;
/** Escape closes a field, unless it is what ends the composing of a letter. */
export const onEscape = (close: () => void) => (e: KeyboardEvent) => { if (e.key === "Escape" && !isComposing(e)) close(); };

export const Chip = ({ tone = "", children }: { tone?: Tone; children: ReactNode }) =>
  <span className={`nx-chip ${tone}`}>{children}</span>;
export const Dot = ({ tone = "go" }: { tone?: Tone | "off" }) => <span className={`nx-dot ${tone}`} aria-hidden="true" />;

type ButtonProps = { look?: Look; small?: boolean } & ComponentPropsWithRef<"button">;
export function Button({ look = "", small, className = "", ...rest }: ButtonProps) {
  return <button type="button" className={`nx-btn ${look} ${small ? "small" : ""} ${className}`} {...rest} />;
}

interface NotedProps { note: string | undefined; children: (described: { "aria-describedby"?: string }) => ReactNode }
/** A button with what to know before it is pressed: beside it, and its description for a screen reader. */
export function Noted({ note, children }: NotedProps) {
  const id = useId();
  if (!note) return children({});
  return <span className="nx-noted">{children({ "aria-describedby": id })}<small id={id}>{note}</small></span>;
}

/** A link that looks like a button: it goes somewhere and changes nothing. */
export const Go = ({ to, children, look = "", small }: { to: string; children: ReactNode; look?: Look; small?: boolean }) => (
  <Link to={to} className={`nx-btn ${look} ${small ? "small" : ""}`}>{children}</Link>
);
export const More = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="nx-more">{children}<Icon name="right" size={13} /></Link>
);

export interface PanelProps { title?: ReactNode; sub?: ReactNode; aside?: ReactNode; children?: ReactNode; className?: string; id?: string }
export function Panel({ title, sub, aside, children, className = "", id }: PanelProps) {
  return (
    <section className={`nx-panel ${className}`} {...(id ? { id } : {})}>
      {title || aside ? (
        <header className="nx-panel-head">
          <div>{title ? <h2>{title}</h2> : null}{sub ? <p className="nx-dim">{sub}</p> : null}</div>
          {aside}
        </header>
      ) : null}
      {children}
    </section>
  );
}

function Trail({ steps }: { steps: { label: string; to?: string }[] }) {
  return (
    <nav className="nx-trail" aria-label="You are here">
      <Link to="/">Home</Link>
      {steps.map((s) => (
        <span key={s.label}>
          <i aria-hidden="true">/</i>
          {s.to ? <Link to={s.to}>{s.label}</Link> : <span aria-current="page">{s.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export interface PageProps {
  trail?: { label: string; to?: string }[];
  title: ReactNode;
  sub?: ReactNode;
  chips?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  narrow?: boolean;
}
/** One page: where you are, its name, what it is for, and the one or two things to do on it. */
export function Page({ trail, title, sub, chips, actions, children, narrow }: PageProps) {
  return (
    <div className={`nx-page ${narrow ? "narrow" : ""}`}>
      {trail ? <Trail steps={trail} /> : null}
      <header className="nx-head">
        <div>
          <h1>{title}</h1>
          {sub ? <p className="nx-sub">{sub}</p> : null}
          {chips ? <div className="nx-chips">{chips}</div> : null}
        </div>
        {actions ? <div className="nx-actions">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** Something kept out of the way until it is asked for. */
export function Disclosure({ id, title, sub, children }: { id: string; title: ReactNode; sub?: ReactNode; children: ReactNode }) {
  const open = !!useSession().showing[id];
  return (
    <section className={`nx-panel nx-disclosure ${open ? "open" : ""}`}>
      <button type="button" aria-expanded={open} onClick={() => session.show(id)}>
        <span><b>{title}</b>{sub ? <span className="nx-dim">{sub}</span> : null}</span>
        <span className="nx-more">{open ? "Hide" : "Show"}<Icon name={open ? "fold" : "down"} size={13} /></span>
      </button>
      {open ? <div className="nx-disclosed">{children}</div> : null}
    </section>
  );
}

/** A few of a long list, from the one at `from`, and all of it on a press. */
export function useFew<T>(id: string, all: T[], most: number, from = 0) {
  const open = !!useSession().showing[id], start = open ? 0 : Math.max(0, Math.min(from, all.length - most));
  return {
    few: open ? all : all.slice(start, start + most), start,
    more: all.length > most ? (
      <button type="button" className="nx-more" aria-expanded={open} onClick={() => session.show(id)}>
        {open ? "Show fewer" : `Show all ${figure(all.length)}`}<Icon name={open ? "fold" : "down"} size={13} />
      </button>
    ) : null,
  };
}

export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="nx-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
);

export function Bar({ value, tone = "go", label }: { value: number; tone?: Tone; label: string }) {
  const percent = Math.round(value * 100);
  return (
    <div className={`nx-bar ${tone}`} role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${percent}%` }} />
    </div>
  );
}

export const Tick = ({ children }: { children: ReactNode }) => (
  <li><Icon name="check" size={15} style={{ color: "var(--go)", marginTop: 3 }} /><span>{children}</span></li>
);
