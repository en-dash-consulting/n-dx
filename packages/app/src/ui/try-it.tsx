import { useEffect, useState, type ReactNode } from "react";
import type { TryIt } from "../contract.js";
import { ActButton } from "./act-button.js";
import { Panel } from "./kit.js";
import type { Req, Shop } from "./model.js";
import { localAddress } from "./result.js";
import { sentence } from "./words.js";

/*
 * THE PROJECT'S OWN APP, with the change in it. Without a way to start it there
 * is nothing here: the lines that are the person's to check are in the list of
 * what was agreed. No picture stands in for the app.
 */
export function TryItPanel({ shop, r }: { shop: Shop; r: Req }) {
  const it = shop.project?.["tryIt"] as TryIt | undefined;
  if (!it) return null;
  const start = (said: string) => <ActButton act="try-it" args={{ id: r.id }} look="primary" busy="Starting…">{said}</ActButton>;
  const stop = <ActButton act="stop-trying" args={{}} busy="Stopping…">Stop it</ActButton>;
  switch (it.state) {
    case "stopped":
      return (
        <Panel title="Try it" sub="Your own app isn't running right now."><div className="nx-actions">{start("Start it")}</div></Panel>
      );
    case "starting":
      return (
        <Panel title="Try it">
          <p role="status">Your app is starting. This can take a moment.</p>
          <div className="nx-actions">{stop}</div>
        </Panel>
      );
    case "failed": {
      const why = sentence(it.said ?? "Why isn't recorded.");
      return (
        <Panel title="Try it">
          <p role="status">Your app didn't start. {why} You can still check the list above by eye.</p>
          <div className="nx-actions">{start("Try again")}</div>
        </Panel>
      );
    }
    case "running": {
      const url = localAddress(it.url);
      if (url) return <Running key={url} url={url} stop={stop} />;
      return (
        <Panel title="Try it">
          <p>Your app is running, but its address isn't one on this computer, so it isn't opened from here.</p>
          <div className="nx-actions">{stop}</div>
        </Panel>
      );
    }
  }
}

/**
 * The app itself, in the page where that is allowed. A browser tells when this page's own rules forbid the frame, and never
 * when the app does, so the other way to open it is always beside it.
 */
function Running({ url, stop }: { url: string; stop: ReactNode }) {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const told = (e: SecurityPolicyViolationEvent) => { if (e.effectiveDirective === "frame-src") setBlocked(true); };
    document.addEventListener("securitypolicyviolation", told);
    return () => document.removeEventListener("securitypolicyviolation", told);
  }, []);
  const sub = blocked ? "Your app is running. It opens in your browser."
    : "This is your own app. If it stays empty, open it in your browser.";
  return (
    <Panel title="Try it" sub={sub}>
      {blocked ? null : (
        <iframe
          className="nx-app" title="Your app" src={url} sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
        />
      )}
      <div className="nx-actions">
        <a className={`nx-btn ${blocked ? "primary" : ""}`} href={url} target="_blank" rel="noreferrer">Open it in your browser</a>
        {stop}
      </div>
    </Panel>
  );
}
