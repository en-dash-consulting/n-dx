import { useRef, useState } from "react";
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
 */
export function TryItPanel({ shop, r }: { shop: Shop; r: Req }) {
  const { dashboard } = useLive();
  const now = shop.project?.["tryIt"] as TryIt | undefined, last = useRef(now), [held, setHeld] = useState(false);
  if (now) last.current = now;
  // A refusal can be that it may not be started anymore. Why is still said then, though there is no app to start.
  const it = now ?? (held ? last.current : undefined);
  if (!it) return null;
  const up = it.state === "starting" || it.state === "running", url = it.state === "running" ? localAddress(it.url) : undefined;
  const onHold = (why: Hold | undefined) => setHeld(why !== undefined);
  const buttons = (
    <div className="nx-actions">
      {url ? <a className="nx-btn primary" href={url} target="_blank" rel="noreferrer">Open it in your browser</a> : null}
      {up ? <ActButton key="stop" act="stop-trying" args={{}} busy="Stopping…">Stop it</ActButton> : (
        <ActButton key="start" act="try-it" args={{ id: r.id }} look="primary" busy="Starting…" onHold={onHold}>
          {it.state === "failed" ? "Try again" : "Start it"}
        </ActButton>
      )}
      {it.state === "failed" ? <a className="nx-btn" href={`${dashboard}?run=output`}>See what your app said</a> : null}
    </div>
  );
  return <Panel className="nx-try" title="Try it" sub={<span role="status">{saidOf(it, url)}</span>} aside={buttons} />;
}

function saidOf(it: TryIt, url: string | undefined): string {
  if (it.state === "stopped") return "Your own app isn't running right now.";
  if (it.state === "starting") return "Your app is starting. This can take a moment.";
  if (it.state === "failed") return `Your app isn't running. ${sentence(it.said ?? "Why isn't recorded.")}`;
  if (!url) return "Your app is running, but it didn't say where to open it on this computer.";
  return "Your app is running. It opens in your browser.";
}
