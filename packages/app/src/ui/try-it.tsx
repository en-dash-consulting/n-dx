import { useEffect, useRef, useState } from "react";
import type { TryIt } from "../contract.js";
import { ActButton, type Hold } from "./act-button.js";
import { Panel } from "./kit.js";
import { useLive } from "./live-context.js";
import type { Req, Shop } from "./model.js";
import { localAddress } from "./result.js";
import { sentence } from "./words.js";

/*
 * THE PROJECT'S OWN APP, with the change in it: one low row above what was
 * agreed. The app opens in the browser, since the server's page rules allow no
 * other site inside these pages. Without a way to start it there is nothing here.
 * One that runs can be stopped whatever became of the request it was started for.
 */
const appOf = (shop: Shop) => shop.project?.["tryIt"] as TryIt | undefined;
const isUp = (it: TryIt) => it.state === "starting" || it.state === "running";
/** The app while it runs and the server can stop it. */
function stoppable(shop: Shop): TryIt | undefined {
  const it = appOf(shop);
  return it && isUp(it) && shop.can("stop-trying") ? it : undefined;
}

/** `r` is the result to try. Without one the app can't be started here, only stopped. */
export function TryItPanel({ shop, r }: { shop: Shop; r: Req | undefined }) {
  const { dashboard } = useLive();
  const now = appOf(shop), last = useRef(now), [held, setHeld] = useState(false), noResult = !r;
  if (now) last.current = now;
  // What a refused start said went away with its button.
  useEffect(() => { if (noResult) setHeld(false); }, [noResult]);
  // A refusal can be that it may not be started anymore. Why is still said then, though there is no app to start.
  const it = r ? now ?? (held ? last.current : undefined) : stoppable(shop);
  if (!it) return null;
  const url = it.state === "running" ? localAddress(it.url) : undefined;
  const onHold = (why: Hold | undefined) => setHeld(why !== undefined);
  const buttons = (
    <div className="nx-actions">
      {url ? <a className="nx-btn primary" href={url} target="_blank" rel="noreferrer">Open it in your browser</a> : null}
      {isUp(it) ? <ActButton key="stop" act="stop-trying" args={{}} busy="Stopping…">Stop it</ActButton> : r ? (
        <ActButton key="start" act="try-it" args={{ id: r.id }} look="primary" busy="Starting…" onHold={onHold}>
          {it.state === "failed" ? "Try again" : "Start it"}
        </ActButton>
      ) : null}
      {it.state === "failed" ? <a className="nx-btn" href={`${dashboard}?run=output`}>See what your app said</a> : null}
    </div>
  );
  return <Panel className="nx-try" title={r ? "Try it" : "Your app"} sub={<span role="status">{saidOf(it, url)}</span>} aside={buttons} />;
}

/** One line for a page that is about something else. */
export function StopApp({ shop }: { shop: Shop }) {
  const it = stoppable(shop);
  if (!it) return null;
  return (
    <div className="nx-strip">
      <p>{it.state === "starting" ? "Your app is starting." : "Your app is running."}</p>
      <ActButton act="stop-trying" args={{}} small busy="Stopping…">Stop your app</ActButton>
    </div>
  );
}

function saidOf(it: TryIt, url: string | undefined): string {
  if (it.state === "stopped") return "Your own app isn't running right now.";
  if (it.state === "starting") return "Your app is starting. This can take a moment.";
  if (it.state === "failed") return `Your app isn't running. ${sentence(it.said ?? "Why isn't recorded.")}`;
  if (!url) return "Your app is running, but it didn't say where to open it on this computer.";
  return "Your app is running. It opens in your browser.";
}
