import { AND, saidOf, sense, type Made, type Sense } from "./asks.js";
import { PRICES, type Prices } from "./shop.js";

/*
 * WHAT A RESULT REALLY CHANGED. The result is held against the list that was
 * agreed, line by line, and the shop beside it is drawn with the change in it.
 * A line only a person can judge says so, so "All checks passed" is never said
 * over something nobody has looked at.
 */
export interface Built { id: string; label: string; said?: string; done: string; answer?: string; trouble?: string; source?: string; steps?: { label: string; note?: string }[] }
export type Feature = "contact" | "signup" | "cake" | "wish" | "sold" | "dark" | "news" | "logo" | "hours";
const NAMES: [Feature, RegExp][] = [["contact", /^contact/i], ["signup", /sign-up error/i], ["cake", /birthday cake/i], ["wish", /wish/i], ["sold", /sold.?out/i], ["dark", /dark/i], ["news", /newsletter/i], ["logo", /\blogo in\b/i], ["hours", /^opening hours/i]];
export const featureOf = (r: { label: string }): Feature | undefined => NAMES.find(([, is]) => is.test(r.label))?.[0];

/** What was asked for on top, once it had been tried. The two the app writes itself are not somebody's words. */
const OURS = ["Fix what the reviews left", "Add an email address to the settings"];
export const tweaksOf = (r: Built) => (r.steps ?? []).filter((s) => s.note === "The tweak you asked for." && !OURS.includes(s.label)).map((s) => s.label);

export interface Outcome { sense?: Sense; /** What was planned at first, when a tweak changed it. */ was?: Sense; feature?: Feature; /** What it changes in the shop, the last word winning. */ made?: Made; /** Tweaks the shop here cannot show. */ unseen: string[]; prices: Prices }
export function outcomeOf(r: Built, prices: Prices = PRICES): Outcome {
  const feature = featureOf(r), read = r.said ? sense(r.said, prices) : undefined, first = read?.draft.label === r.label ? read : undefined, now = { ...prices }, unseen: string[] = [];
  let last = first?.made ? first : undefined;
  const take = (m?: Made) => { if (m?.of === "price") for (const [name, , to] of m.changes) now[name] = to; };
  take(last?.made);
  for (const tweak of tweaksOf(r)) {
    const names = last?.made?.of === "price" ? last.made.changes.map(([n]) => n.toLowerCase()).join(" ") : "", next = (names ? sense(`${tweak} for the ${names}`, now) : undefined) ?? sense(`${saidOf(r.said ?? "")[0]}${AND}${tweak}`, now) ?? sense(tweak, now);
    if (last?.made && next?.made?.of === last.made.of && JSON.stringify(next.made) !== JSON.stringify(last.made)) { take(next.made); last = next.made.of === "price" ? sense(says(next.made, now), prices) ?? next : next; } else unseen.push(tweak);
  }
  const kept = last ?? first;
  return { ...(kept ? { sense: kept } : {}), ...(feature ? { feature } : {}), ...(last?.made ? { made: last.made } : {}), ...(last && first && last !== first ? { was: first } : {}), unseen, prices: now };
}
/** The new prices again, from what they were before any of it. */
const says = (m: Made & { of: "price" }, now: Prices) => `change ${m.changes.map(([n]) => `the ${n.toLowerCase()} to $${now[n]!.toFixed(2)}`).join(" and ")}`;

/** The prices once these changes are in, oldest first. */
export const pricesAfter = (all: Built[]): Prices => all.reduce<Prices>((now, r) => outcomeOf(r, now).prices, PRICES);
