import { Link } from "@graview/pages";
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { session, useSession } from "./session.js";

/* The line drawings n-dx's own pages already use, one per idea. */
const ICONS: Record<string, string> = {
  home: "M3 11l9-8 9 8v10H3z M9 21v-6h6v6", about: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10", pending: "M4 6h16 M4 12h16 M4 18h10",
  health: "M3 12h4l2-6 4 12 2-6h6", needs: "M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9 M10 21h4",
  projects: "M3 6a2 2 0 012-2h4l2 3h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z", building: "M12 2l8.5 5v10L12 22l-8.5-5V7z M12 12l8.5-5 M12 12v10 M12 12L3.5 7",
  computer: "M3 4h18v12H3z M8 20h8 M12 16v4", usage: "M12 22a10 10 0 100-20 10 10 0 000 20z M12 7v5l3 3", ai: "M12 3v4 M12 17v4 M3 12h4 M17 12h4 M6 6l2.5 2.5 M15.5 15.5L18 18 M18 6l-2.5 2.5 M8.5 15.5L6 18",
  ideas: "M9 18h6 M10 21h4 M12 3a6 6 0 00-4 10.5c.8.8 1 1.500 1 2.500h6c0-1 .2-1.700 1-2.500A6 6 0 0012 3z", results: "M9 12l2 2 4-4 M5 4h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1z",
  team: "M9 11a4 4 0 100-8 4 4 0 000 8z M2 21v-1a6 6 0 0112 0v1 M17 11a3 3 0 100-6 M22 21v-1a5 5 0 00-4-4.900", guide: "M4 5h16v11H9l-5 4z M8 9h8 M8 12.500h5",
  eye: "M2 12s3.800-7 10-7 10 7 10 7-3.800 7-10 7S2 12 2 12z M12 15a3 3 0 100-6 3 3 0 000 6z", look: "M11 18a7 7 0 100-14 7 7 0 000 14z M16 16l5 5", shield: "M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z M9 12l2 2 4-4", more: "M5 12h.01 M12 12h.01 M19 12h.01", plus: "M12 5v14 M5 12h14", close: "M6 6l12 12 M18 6L6 18", wide: "M4 9V4h5 M20 15v5h-5 M4 4l6 6 M20 20l-6-6",
  rail: "M4 4h16v16H4z M9 4v16", up: "M12 19V5 M6 11l6-6 6 6", down: "M6 9l6 6 6-6", fold: "M6 15l6-6 6 6", right: "M9 6l6 6-6 6", undo: "M9 7L4 12l5 5 M4 12h10a6 6 0 010 12", check: "M5 12.500l4.500 4.500L19 7.500", alert: "M12 3l10 18H2z M12 10v5 M12 18h.01",
  request: "M20 7H7 M10 4L7 7l3 3 M4 17h13 M14 20l3-3-3-3", step: "M9 12l2 2 4-4 M5 4h14a1 1 0 011 1v14a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1z", run: "M12 22a10 10 0 100-20 10 10 0 000 20z M10 8l6 4-6 4z", save: "M12 16a4 4 0 100-8 4 4 0 000 8z M2 12h6 M16 12h6", folder: "M3 6a2 2 0 012-2h4l2 3h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z", sun: "M12 17a5 5 0 100-10 5 5 0 000 10z M12 1v2 M12 21v2 M4.200 4.200l1.400 1.400 M18.400 18.400l1.400 1.400 M1 12h2 M21 12h2 M4.200 19.800l1.400-1.400 M18.400 5.600l1.400-1.400",
};
export function Icon({ name, size = 16, style }: { name: string; size?: number; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", ...style }}>
      <path d={ICONS[name] ?? ICONS["pending"]!} />
    </svg>
  );
}

export type Tone = "" | "go" | "ask" | "stop";
export const Chip = ({ tone = "", children, title }: { tone?: Tone; children: ReactNode; title?: string }) => <span className={`nx-chip ${tone}`} title={title}>{children}</span>;
export const Dot = ({ tone = "go" }: { tone?: Tone | "off" }) => <span className={`nx-dot ${tone}`} aria-hidden="true" />;

export function Button({ look = "", small, className = "", ...rest }: { look?: "" | "primary" | "quiet"; small?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`nx-btn ${look} ${small ? "small" : ""} ${className}`} {...rest} />;
}
export const Go = ({ to, children, look = "", small, title }: { to: string; children: ReactNode; look?: "" | "primary" | "quiet"; small?: boolean; title?: string }) => (
  <Link to={to} className={`nx-btn ${look} ${small ? "small" : ""}`} {...(title ? { title } : {})}>{children}</Link>
);
export const More = ({ to, children, title }: { to: string; children: ReactNode; title?: string }) => (
  <Link to={to} className="nx-more" {...(title ? { title } : {})}>{children}<Icon name="right" size={13} /></Link>
);

export function Panel({ title, sub, aside, children, className = "", id }: { title?: ReactNode; sub?: ReactNode; aside?: ReactNode; children?: ReactNode; className?: string; id?: string }) {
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

/** One page: where you are, its name, what it is for, and the one or two things to do on it. */
export function Page({ trail, title, sub, chips, actions, children, narrow }: { trail?: { label: string; to?: string }[]; title: ReactNode; sub?: ReactNode; chips?: ReactNode; actions?: ReactNode; children?: ReactNode; narrow?: boolean }) {
  return (
    <div className={`nx-page ${narrow ? "narrow" : ""}`}>
      {trail ? (
        <nav className="nx-trail" aria-label="You are here">
          <Link to="/">Home</Link>
          {trail.map((s, i) => <span key={i}><i aria-hidden="true">/</i>{s.to ? <Link to={s.to}>{s.label}</Link> : <span aria-current="page">{s.label}</span>}</span>)}
        </nav>
      ) : null}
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
export function Disclosure({ id, title, sub, open: openLabel = "Show", children }: { id: string; title: ReactNode; sub?: ReactNode; open?: string; children: ReactNode }) {
  const open = !!useSession().showing[id];
  return (
    <section className={`nx-panel nx-disclosure ${open ? "open" : ""}`}>
      <button type="button" aria-expanded={open} onClick={() => session.show(id)}>
        <span><b>{title}</b>{sub ? <span className="nx-dim">{sub}</span> : null}</span>
        <span className="nx-more">{open ? "Hide" : openLabel}<Icon name={open ? "fold" : "down"} size={13} /></span>
      </button>
      {open ? <div className="nx-disclosed">{children}</div> : null}
    </section>
  );
}
export const Facts = ({ rows }: { rows: [ReactNode, ReactNode][] }) => <dl className="nx-facts">{rows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const Bar = ({ value, tone = "go", label }: { value: number; tone?: Tone; label: string }) => <div className={`nx-bar ${tone}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${value * 100}%` }} /></div>;
export const Tick = ({ children }: { children: ReactNode }) => <li><Icon name="check" size={15} style={{ color: "var(--go)", marginTop: 3 }} /><span>{children}</span></li>;
