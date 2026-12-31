import type { Req, ShopWords } from "../ui/model.js";
import { sense, type Made } from "./asks.js";
import { outcomeOf } from "./made.js";
import { pricesNow, understand, type Draft } from "./words.js";

/*
 * WHAT IS NOTICED BEFORE ANYTHING IS PLANNED: words that say too little,
 * several things in one go, and something that is here already. A model would
 * judge these; here a list of topics does, so it reads the same twice.
 */
interface Topic { key: string; is: RegExp; /** The request it repeats, in the sample shop. */ id?: string; said: string; /** What it cannot come before. */ after?: string }
const TOPICS: Topic[] = [
  { key: "cake", is: /\b(birthday )?cakes?\b/, said: "Let customers order a cake ahead of time" },
  { key: "deliver", is: /\b(home )?deliver(y|ies|ed)?\b/, said: "Deliver orders to the customer's door", after: "cake" },
  { key: "track", is: /\btrack(ing)?( the| a| their)?( driver| delivery| order)?\b|\bthe driver\b/, said: "Show customers where their delivery is", after: "deliver" },
  { key: "wish", is: /\bwish ?lists?\b/, said: "Add a wish list customers can save products to" },
  { key: "sold", is: /\bsold out\b|\bout of stock\b/, said: "Show which breads are sold out today" },
  { key: "dark", is: /\bdark( mode| theme)?\b|\bnight mode\b/, id: "dark", said: "Dark mode" },
  { key: "gift", is: /\bgift ?cards?\b/, id: "gift", said: "Accept gift cards" },
  { key: "news", is: /\bnews ?letters?( sign[ -]?up)?\b/, id: "news", said: "A newsletter sign-up box" },
  { key: "loyal", is: /\bloyalty( points| cards?| program)?\b/, id: "loyal", said: "Loyalty points" },
  { key: "contact", is: /\bcontact( us)?( form| page)?\b/, id: "contact", said: "A contact page" },
  { key: "card", is: /\b(pay|paying|payments?|take|accept)\b[^,]{0,14}(?<!gift )\bcards?\b|\bcard payments?\b/, id: "card", said: "Pay by card" },
  { key: "codes", is: /\b(discount|coupon|promo)( codes?)?\b/, id: "codes", said: "Discount codes" },
  { key: "reset", is: /\b(forgot(ten)?|reset)( my| their| the| a)? passwords?\b/, id: "reset", said: "Reset a forgotten password" },
  { key: "past", is: /\b(past|old|previous) orders?\b|\border history\b/, id: "past", said: "See past orders" },
  { key: "receipt", is: /\breceipts?\b/, id: "receipt", said: "Email a receipt" },
  { key: "hours", is: /\bopening (hours|times)\b/, id: "hours", said: "Show opening hours" },
];
const set = (words: string) => new Set(words.split(" "));
/** Words that ask for something without saying what. */
const SMALL = set("a an the to for of in on at by with and or it its this that these is are be i i'd we we'd us my our me you please can could would like want need add make build create give have get let put do new some all every page site website shop app store people customers visitors everyone"), LOOSE = set("better nicer nice good great best improve improved improvement fix change update work working works thing things stuff something anything more help cool modern look looks looking everything faster really much bit little up"), ABOUT = set("order orders after accept take show see send email from home shop's");
const wordsOf = (said: string) => said.toLowerCase().replace(/[^a-z0-9' -]+/g, " ").split(/\s+/).filter(Boolean);
const topicsIn = (said: string) => TOPICS.filter((t) => t.is.test(said.toLowerCase()));

/** Nothing in it says what to build, so a plan would be a guess. */
export const tooLittle = (said: string) => wordsOf(said).every((w) => SMALL.has(w) || LOOSE.has(w));
/** Did they say how it should change, if not what? */
export const wantsBetter = (said: string) => /better|nicer|nice|good|great|improve|modern|cool|best/i.test(said);

/** The request these words ask for again, and nothing more than that. */
export function already(said: string, shop: ShopWords): Req | undefined {
  const [t, more] = topicsIn(said), same = t?.id && !more && wordsOf(said.toLowerCase().replace(t.is, " ")).every((w) => SMALL.has(w) || ABOUT.has(w)) ? shop.request(t.id) : undefined;
  if (same) return same;
  const label = understand(said, shop.project.id ? shop : undefined).label.toLowerCase();
  if (!shop.parts.length) return undefined;
  const wants = sense(said, pricesNow(shop.kept))?.made;
  return shop.requests.find((r) => r.label.toLowerCase() === label && (!wants || alike(wants, outcomeOf(r).made)));
}
/** The same outcome, not only the same name: a second new price for the bread is its own request. */
const alike = (a: Made, b?: Made) => !!b && (a.of === "price" && b.of === "price" ? JSON.stringify(a.changes.map(([n, , to]) => [n, to])) === JSON.stringify(b.changes.map(([n, , to]) => [n, to])) : JSON.stringify(a) === JSON.stringify(b));

export interface Piece { key: string; said: string; d: Draft; have?: Req; after?: string }
/** Each thing asked for on its own, in the order they can be built, or nothing when there is only one. */
export function pieces(said: string, shop: ShopWords): Piece[] | undefined {
  const all = topicsIn(said);
  if (all.length < 2 || !shop.parts.length) return undefined;
  return all.map((t) => {
    const have = t.id ? shop.request(t.id) : shop.requests.find((r) => r.label === understand(t.said, shop).label), after = all.some((x) => x.key === t.after) ? t.after : undefined;
    return { key: t.key, said: t.said, d: understand(t.said, shop), ...(have ? { have } : {}), ...(after ? { after } : {}) };
  });
}

/** What "better" could mean here, taken from what is already waiting. */
export const waysToBetter = (shop: ShopWords) => ([["Nicer to look at", "dark"], ["Quicker to pay", "fast"], ["Safer to change later", "untangle"]] as const).flatMap(([said, id]) => {
  const r = shop.pending.find((x) => x.id === id && x.standing !== "held");
  return r ? [{ said, r }] : [];
});
