import { PagesApp } from "@graview/pages";
import { useMemo, useSyncExternalStore } from "react";
import { projectOf } from "../base.js";
import { app } from "../domain/app.js";
import { brand } from "../domain/brand.js";
import type { Hub } from "../source/hub.js";
import type { Live } from "../source/live.js";
import { YOU } from "../source/store.js";
import { LineOf } from "./link-line.js";
import { LiveContext } from "./live-context.js";
import { pages, views } from "./pages.js";

const registry = pages(), drawn = views();

export interface WindowProps {
  live: Live;
  hub: Hub;
  /** Where the pages are mounted (src/base.ts). */
  basename: string;
  /** For tests: the page to draw, with no real address behind it. */
  initialPath?: string;
}

/** The whole app over one project, from before its first answer. */
export function AppWindow({ live, hub, basename, initialPath }: WindowProps) {
  const { said, link } = useSyncExternalStore(live.heard, live.get), others = useSyncExternalStore(hub.heard, hub.get);
  const { store, look, send, call } = live;
  // Made once: an answer reaches the pages through the store and the context, and never puts new pages in their place.
  const all = useMemo(() => (
    <PagesApp
      context={{ store, principal: YOU, brand, views: drawn, settings: app.settings ?? [], app, sceneUnderPages: false, quickAsk: false }}
      registry={registry}
      {...(basename ? { basename } : {})}
      {...(initialPath === undefined ? {} : { initialPath })}
    />
  ), [store, basename, initialPath]);
  const dashboard = `${projectOf(basename)}/`;
  const following = useMemo(
    () => (said ? { said, link, others, dashboard, look, send, call } : undefined), [said, link, others, dashboard, look, send, call],
  );
  if (!following) return <Opening live={live} />;
  return <LiveContext.Provider value={following}>{all}</LiveContext.Provider>;
}

/** The window before there is anything to put in it: its shape, holding still. */
function Opening({ live }: { live: Live }) {
  const { link } = live.get();
  return (
    <div className="nx" aria-busy={link !== "outdated"}>
      <header className="nx-title" />
      <LineOf link={link} look={live.look} empty />
      <div className="nx-body">
        <div className="nx-side" />
        <main className="nx-main">
          <div className="nx-page">
            <h1 className="sr">{link === "outdated" ? "This page needs an update" : "Opening your project"}</h1>
            {link === "outdated" ? null : <div className="nx-outline" aria-hidden="true"><i /><i /><i /></div>}
          </div>
        </main>
      </div>
      <footer className="nx-status" />
    </div>
  );
}
