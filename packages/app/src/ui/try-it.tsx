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
 * agreed, and the app under it where the page may hold it. Without a way to
 * start it there is nothing here. No picture stands in for the app.
 */
export function TryItPanel({ shop, r }: { shop: Shop; r: Req }) {
  const { dashboard } = useLive(), blocked = useBlocked();
  const now = shop.project?.["tryIt"] as TryIt | undefined, last = useRef(now), [held, setHeld] = useState(false);
  if (now) last.current = now;
  // A refusal can be that it may not be started anymore. Why is still said then, though there is no app to start.
  const it = now ?? (held ? last.current : undefined);
  if (!it) return null;
  const up = it.state === "starting" || it.state === "running", url = it.state === "running" ? localAddress(it.url) : undefined;
  const framed = url !== undefined && !blocked, onHold = (why: Hold | undefined) => setHeld(why !== undefined);
  const buttons = (
    <div className="nx-actions">
      {url ? (
        <a className={`nx-btn ${framed ? "" : "primary"}`} href={url} target="_blank" rel="noreferrer">Open it in your browser</a>
      ) : null}
      {up ? <ActButton key="stop" act="stop-trying" args={{}} busy="Stopping…">Stop it</ActButton> : (
        <ActButton key="start" act="try-it" args={{ id: r.id }} look="primary" busy="Starting…" onHold={onHold}>
          {it.state === "failed" ? "Try again" : "Start it"}
        </ActButton>
      )}
      {it.state === "failed" ? <a className="nx-btn" href={`${dashboard}?run=output`}>See what your app said</a> : null}
    </div>
  );
  return (
    <Panel className="nx-try" title="Try it" sub={<span role="status">{saidOf(it, url, framed)}</span>} aside={buttons}>
      {framed ? (
        <iframe
          key={url} className="nx-app" title="Your app" src={url}
          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
        />
      ) : null}
    </Panel>
  );
}

function saidOf(it: TryIt, url: string | undefined, framed: boolean): string {
  if (it.state === "stopped") return "Your own app isn't running right now.";
  if (it.state === "starting") return "Your app is starting. This can take a moment.";
  if (it.state === "failed") return `Your app isn't running. ${sentence(it.said ?? "Why isn't recorded.")}`;
  if (!url) return "Your app is running, but it didn't say where to open it on this computer.";
  return framed ? "This is your own app. If it stays empty, open it in your browser." : "Your app is running. It opens in your browser.";
}

/**
 * Whether this page's own rules forbid the frame. A browser tells that, and never when the app forbids it, so the other
 * way to open it is always beside it.
 */
function useBlocked(): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const told = (e: SecurityPolicyViolationEvent) => { if (e.effectiveDirective === "frame-src") setBlocked(true); };
    document.addEventListener("securitypolicyviolation", told);
    return () => document.removeEventListener("securitypolicyviolation", told);
  }, []);
  return blocked;
}
