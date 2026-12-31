import { AppMark } from "@graview/primitives";
import { Link } from "@graview/pages";
import { useEffect, useRef, useState } from "react";
import { brand } from "../domain/brand.js";
import { Icon } from "./icon.js";
import { useLive } from "./live-context.js";
import type { Shop } from "./model.js";
import { NeighborLine } from "./sidebar.js";

/** The project's name in the top bar, and under it the ways out of this page: about it, its dashboard, another project. */
export function ProjectMenu({ shop }: { shop: Shop }) {
  const [open, setOpen] = useState(false), { others, dashboard } = useLive();
  const whole = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null);
  const name = shop.project?.label ?? "n-dx";

  useEffect(() => {
    if (!open) return;
    const elsewhere = (e: Event) => { if (!whole.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      opener.current?.focus();
    };
    document.addEventListener("pointerdown", elsewhere);
    document.addEventListener("focusin", elsewhere);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", elsewhere);
      document.removeEventListener("focusin", elsewhere);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="nx-project" ref={whole}>
      <button
        type="button" className="project" ref={opener} aria-expanded={open} aria-label={`${name}, project menu`}
        onClick={() => setOpen(!open)}
      >
        <AppMark brand={brand} /><b>{name}</b><Icon name="down" size={13} />
      </button>
      {open ? (
        <nav className="nx-pop" aria-label="Project menu">
          <Link className="nx-row" to="/about" onClick={() => setOpen(false)}>
            <Icon name="about" /><span><b>About {name}</b><small>What it is and what it does</small></span>
          </Link>
          {/* Not one of these pages, so it is a page load and no link of the router's. */}
          <a className="nx-row" href={dashboard}>
            <Icon name="projects" /><span><b>Open the dashboard</b><small>The detailed view of this project</small></span>
          </a>
          {others.length ? <hr /> : null}
          {others.map((near) => <NeighborLine key={near.id} near={near} />)}
        </nav>
      ) : null}
    </div>
  );
}
