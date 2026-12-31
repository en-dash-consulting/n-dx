import type { ReactNode } from "react";
import { Chip, Icon } from "./kit.js";
import { type Req, type ShopWords } from "./model.js";
import { Sketch } from "./sketch.js";

/* ------------------------------------------- pending work, in lanes */

export const STANDING: Record<string, { said: string; tone: "" | "go" | "ask" | "stop" }> = {
  sort: { said: "not sorted", tone: "ask" }, question: { said: "needs an answer", tone: "ask" }, shape: { said: "needs a finish line", tone: "ask" }, ready: { said: "ready", tone: "" }, held: { said: "taken", tone: "" },
  waiting: { said: "waiting", tone: "" }, out: { said: "taken out", tone: "" }, building: { said: "being built", tone: "go" }, paused: { said: "paused", tone: "stop" }, queued: { said: "waiting for a slot", tone: "" }, arrived: { said: "from a teammate", tone: "ask" }, trying: { said: "ready to try", tone: "ask" }, kept: { said: "kept", tone: "go" },
};

export function Lanes({ shop, items, onOpen }: { shop: ShopWords; items: Req[]; onOpen: (id: string) => void }) {
  const lanes = [...shop.parts.map((p) => ({ id: p.id, name: p.label })), { id: "", name: "Not sorted yet" }].map((l) => ({ ...l, items: items.filter((r) => (r.part?.id ?? "") === l.id) })).filter((l) => l.items.length);
  return (
    <div className="nx-lanes">{lanes.map((l) => {
      const waits = l.items.filter((r) => r.after), chained = new Set(waits.map((r) => r.id));
      const line: { r: Req; after: boolean }[] = [];
      for (const r of l.items) { if (chained.has(r.id)) continue; line.push({ r, after: false }); for (const w of waits.filter((x) => x.after!.id === r.id)) line.push({ r: w, after: true }); }
      for (const w of waits) if (!line.some((x) => x.r.id === w.id)) line.push({ r: w, after: false });
      return <section key={l.id} aria-label={l.name}><h2>{l.name}</h2><div>{line.map(({ r, after }) => <Tile key={r.id} r={r} after={after} onOpen={onOpen} />)}</div></section>;
    })}</div>
  );
}
function Tile({ r, after, onOpen }: { r: Req; after: boolean; onOpen: (id: string) => void }): ReactNode {
  const s = STANDING[r.standing]!;
  return <>{after ? <span className="then" title="Starts once the one before it is kept"><Icon name="right" size={15} />then</span> : null}<button type="button" className={`tile ${r.standing}`} onClick={() => onOpen(r.id)}><Sketch r={r} open={["question", "shape", "sort"].includes(r.standing)} /><b>{r.rank ? <em>{r.rank}</em> : null}{r.label}</b><Chip tone={s.tone}>{r.standing === "held" ? `${r.holder} has this` : s.said}</Chip></button></>;
}
