import { useSearchParams } from "@graview/pages";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Chip, Go, Icon, More, Page } from "./kit.js";
import { count, keptBy, usedOf, useShop, type Ctx, type Req, type ShopWords } from "./model.js";
import { TODAY } from "../data/seed.js";
import { ProductMap } from "./product-map.js";

/*
 * WHAT CHANGED, AND WHEN. A calendar answered this with a month of empty
 * squares. Here the days with nothing in them are left out, and each change is
 * shown where it landed on the product map. "Watch it grow" plays them from
 * the first to the last, so somebody new sees how the product got here.
 */
const DAY = 86_400_000, noon = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
export const say = (iso: string, how: Intl.DateTimeFormatOptions) => new Date(noon(iso)).toLocaleDateString("en-US", { ...how, timeZone: "UTC" });
/** Monday of the week a day is in. */
const week = (iso: string) => noon(iso) - ((new Date(noon(iso)).getUTCDay() + 6) % 7) * DAY;
export function periodOf(iso: string, today = TODAY): string {
  const weeks = Math.round((week(today) - week(iso)) / (7 * DAY));
  return weeks <= 0 ? "This week" : weeks === 1 ? "Last week" : say(iso, { month: "long", ...(iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}
/** Newest first, a heading for each stretch of time that has something in it. */
export function periods(kept: Req[]): { name: string; items: Req[] }[] {
  const all: { name: string; items: Req[] }[] = [];
  for (const r of kept) { const name = periodOf(r.keptOn ?? TODAY); if (all.at(-1)?.name === name) all.at(-1)!.items.push(r); else all.push({ name, items: [r] }); }
  return all;
}
/** What is not on the map yet once only the first `n` changes have been kept. */
export const notYet = (kept: Req[], n: number): ReadonlySet<string> => new Set(kept.slice(0, Math.max(0, kept.length - n)).flatMap((r) => r.adds.map((a) => a.id)));
/** Works today, and no request of ours added it. */
export const before = (shop: ShopWords) => shop.parts.flatMap((p) => p.does).filter((d) => d.state === "works" && !d.request).length;

const BEAT = 1700;
/** Plays `n` changes from the first to the last. How many have landed while it plays, or null when it is not playing. */
export function useGrow(n: number, end?: () => void) {
  const [played, setPlayed] = useState<number | null>(null);
  useEffect(() => {
    if (played === null) return;
    const t = setTimeout(() => { if (played < n) setPlayed(played + 1); else { setPlayed(null); end?.(); } }, played ? BEAT : 900);
    return () => clearTimeout(t);
  }, [played, n, end]);
  return [played, setPlayed] as const;
}
export function Changes({ context }: { context: Ctx }) {
  const shop = useShop(context), kept = shop.kept, [query, setQuery] = useSearchParams(), groups = useMemo(() => periods(kept), [kept]);
  /** Puts the chosen change in the address, so a link opens on it, and leaves the rest of the address alone. */
  const point = useCallback((id: string) => setQuery((was) => { const next = new URLSearchParams(was); if (id) next.set("change", id); else next.delete("change"); return next; }, { replace: true }), [setQuery]);
  const clear = useCallback(() => point(""), [point]), [played, setPlayed] = useGrow(kept.length, clear);
  const r = played === null ? kept.find((x) => x.id === query.get("change")) ?? kept[0] : played ? kept[kept.length - played] : undefined;
  const pick = (id: string) => { setPlayed(null); point(id); };
  const already = before(shop), first = kept.at(-1)?.keptOn;

  if (!kept.length) return <Page trail={[{ label: `About ${shop.project.label}`, to: "/about" }, { label: "What changed" }]} title="What changed" sub="Nothing has been kept yet. Once you keep a result, it shows up here."><Go look="primary" to="/">Go to Home</Go></Page>;
  return (
    <Page trail={[{ label: `About ${shop.project.label}`, to: "/about" }, { label: "What changed" }]} title="What changed" sub={`${count(kept.length, "change")} kept since ${say(first!, { month: "long", day: "numeric" })}. Choose one to see where it landed. ${shop.project.id === "sample" ? "" : `Kept means saved to ${shop.project.label}. Publishing it is a separate step that n-dx doesn't do.`}`.trim()}
      actions={kept.length > 1 ? <Button look={played === null ? "primary" : ""} onClick={() => setPlayed(played === null ? 0 : null)}>{played === null ? "Watch it grow" : "Stop"}</Button> : null}>
      <div className="nx-changes">
        <div className="list">
          {groups.map((g) => (
            <section key={g.name} aria-label={g.name}><h2>{g.name}</h2>
              <ol>{g.items.map((x) => (
                <li key={x.id} className={played !== null && kept.indexOf(x) < kept.length - played ? "later" : ""}><button type="button" aria-pressed={r?.id === x.id} onClick={() => pick(x.id)}>
                  <time dateTime={x.keptOn}><small>{say(x.keptOn!, { weekday: "short" })}</small>{say(x.keptOn!, { month: "short", day: "numeric" })}</time>
                  <span><b>{x.label}</b><small>{x.part?.label ?? "All of it"}</small></span></button></li>))}</ol></section>))}
          {already ? <p className="start"><Icon name="check" size={14} />{count(already, "thing")} already worked before the first of these.</p> : null}
        </div>
        <div className="where">
          <ProductMap parts={shop.parts} {...(r?.part ? { lit: r.part.id } : {})} {...(r?.adds[0] ? { landed: r.adds[0].id } : {})} {...(played === null ? {} : { hidden: notYet(kept, played) })}
            {...(r ? { mark: { ...(r.adds[0] ? { does: r.adds[0].id } : {}), ...(r.part ? { part: r.part.id } : {}), title: r.label, said: say(r.keptOn!, { month: "long", day: "numeric" }) } } : {})} />
          <article aria-live="polite">{r ? <>
            <div><b>{r.done || r.label}</b><small>{[keptBy(r), r.source.startsWith(r.by ?? "You") ? "" : `${r.source.split(" · ")[0]} asked for it`, r.from ? `${r.from} built it` : r.by ? "" : `used ${usedOf(r)}`].filter(Boolean).join(" · ")}</small></div>
            {played === null ? <More to={`/result/${r.id}`}>Check it again</More> : <Chip>{played} of {kept.length}</Chip>}</> : <div><b>Before the first change</b><small>{count(already, "thing")} already worked.</small></div>}</article>
        </div>
      </div>
    </Page>
  );
}
