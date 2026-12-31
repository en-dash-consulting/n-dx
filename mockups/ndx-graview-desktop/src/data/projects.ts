import type { Found, Records } from "../domain/setup.js";
import { recordsOf } from "../domain/setup.js";
import { CHECKS, CODES, PARTS, RELIES } from "./seed.js";

/*
 * THE THREE WAYS IN. A practice shop that comes with n-dx, a folder somebody
 * already has, and nothing at all. Each is what n-dx would find there on the
 * first day: what works, and no requests, because nobody has asked yet.
 */
export type Way = "practice" | "folder" | "new";

const PRACTICE: Found = {
  id: "sample", label: "practice-shop", summary: "A small bakery's online shop, made for practice. The customers, the orders and the cards are all pretend.", users: "Only you", runsOn: "This computer",
  parts: [
    { id: "shop", label: "Shop front", one: "Customers see what was baked today.", lives: ["c-pages", "c-shared"], rules: ["Prices always include tax"], does: [{ id: "a-photos", label: "Shows products with photos and prices" }, { id: "a-hours", label: "Shows today's opening hours" }, { id: "a-contact", label: "Has a contact page" }] },
    { id: "pay", label: "Checkout", one: "Customers pay for an order.", lives: ["c-basket", "c-shared"], rules: ["An order is never charged twice"], does: [{ id: "a-basket", label: "Keeps a cart" }, { id: "a-card", label: "Takes a pretend card payment" }] },
    { id: "acct", label: "Accounts", one: "Customers sign up and see past orders.", lives: ["c-people", "c-shared"], rules: ["Passwords are never stored in readable form"], does: [{ id: "a-signup", label: "Lets anyone sign up" }, { id: "a-past", label: "Shows a customer their past orders" }] },
  ],
  code: [
    { id: "c-pages", label: "Pages", one: "What customers see.", files: 11, tier: "seen", relies: ["c-shared"] },
    { id: "c-basket", label: "Cart", one: "The cart and paying.", files: 6, tier: "seen", relies: ["c-shared"] },
    { id: "c-people", label: "Accounts", one: "Sign-up and past orders.", files: 5, tier: "seen", relies: ["c-shared"] },
    { id: "c-shared", label: "Shared parts", one: "Buttons, forms and helpers used everywhere.", files: 7, tier: "shared", relies: [] },
  ],
  checks: [{ label: "Automatic tests", inPlace: true }, { label: "Checks run on every change", inPlace: true }, { label: "One-step release", inPlace: false }, { label: "Error monitoring", inPlace: false }],
};
/** my-shop on its first day with n-dx: everything that worked before anybody asked for anything. */
const MY_SHOP: Found = {
  id: "my-shop", label: "my-shop", summary: "An online shop for a small bakery. Customers browse products, pay by card and get a receipt by email. The owner manages products and orders from an admin page.", users: "Customers, and the shop owner", runsOn: "A website, with a database and an email service",
  parts: PARTS.map(([id, label, one, lives, rules, does]) => ({ id, label, one, lives: lives.map((x) => `c-${x}`), rules, does: does.filter(([key, , state]) => state === "works" || key === "signup").map(([key, text]) => ({ id: `a-${key}`, label: text })) })),
  code: CODES.map(([id, label, files, tier, one]) => ({ id: `c-${id}`, label, files, tier, one, relies: (RELIES[id] ?? []).map((x) => `c-${x}`) })) as Found["code"],
  checks: CHECKS.map(([label, inPlace]) => ({ label, inPlace })),
};
/** An empty folder. What it does is up to the first request. */
const nothingYet = (label: string, said: string): Found => ({ id: "new", label, summary: said, users: "Not decided yet", runsOn: "This computer", parts: [], code: [], checks: [{ label: "Automatic tests", inPlace: false }, { label: "One-step release", inPlace: false }] });
export const foundIn = (way: Way, name = "my-project", said = ""): Found => (way === "practice" ? PRACTICE : way === "folder" ? MY_SHOP : nothingYet(name, said));

/** A few things worth asking for first: small, easy to see, and each a good try. The quickest is first. */
export const STARTS: Record<string, string[]> = {
  sample: ["Let visitors switch the shop to dark", "Add a wish list customers can save products to", "Let customers order a birthday cake ahead of time"],
  "my-shop": ["Show which breads are sold out today", "Add a wish list customers can save products to", "Let customers order a birthday cake ahead of time"],
  new: ["Let me put them in order", "Show how many are left", "Add a note to each one"],
};
/** Ideas for something from nothing: the sentence, and a short name for its folder. */
export const FROM_NOTHING: [string, string][] = [["Keep track of recipes I want to try", "recipes"], ["A packing list for our trip", "trip-packing"], ["A sign-up sheet for the bake sale", "bake-sale"]];

/* ------------------------------------------------- opening moments */

/** A computer n-dx was just installed on: an AI, maybe, and no project. */
export function newHere(s: Records, claude = "connected") {
  const stay = new Set(["claude", "codex", "u-out-claude", "p-hub"]);
  s.nodes = s.nodes.filter((n) => stay.has(n.id)); s.edges = s.edges.filter((e) => stay.has(e.from) && stay.has(e.to));
  const patch = (id: string, to: Record<string, unknown>) => Object.assign(s.nodes.find((n) => n.id === id)!, to);
  patch("claude", { state: claude }); patch("codex", { state: "not here" });
  const hub = s.nodes.find((n) => n.id === "p-hub")!;
  delete hub["mark"]; Object.assign(hub, { note: "Keeps this window up to date", state: "fine", since: "just now", order: 0 });
}
/** The same computer with one project set up on it, and any others it already knows. */
export function setUpIn(s: Records, f: Found, others: Found[] = []) {
  newHere(s);
  const made = recordsOf(f, "claude");
  s.nodes.push(...made.nodes, ...others.map((o) => ({ id: o.id, kind: "project", label: o.label, summary: o.summary, users: o.users, runsOn: o.runsOn, open: false, keptSinceAnalysis: 0 }))); s.edges.push(...made.edges);
}

/* ------------------------------------------------- a teammate's copy */

/** What a folder says about itself before it is opened: somebody already set it up. */
export const SHARED = { id: "my-shop", by: "Alex", changes: 7, link: "github.com/sunny-bakery/my-shop" };
/*
 * MY-SHOP ON A TEAMMATE'S COMPUTER. What travels with the folder is what the
 * product does, the plan, what the analysis found and every kept change with
 * who made it. What does not: builds under way, reviews, what anything used,
 * leftovers and the owner's other projects. Those stay where they happened.
 */
export function joinIn(s: Records) {
  const kind = (k: string) => s.nodes.filter((n) => n.kind === k), get = (id: string) => s.nodes.find((n) => n.id === id)!;
  const under = new Set(["signup", "contact"]), to = (edge: string, ids: Set<string>) => s.edges.filter((e) => e.kind === edge && ids.has(e.to)).map((e) => e.from);
  const runs = new Set(to("run-of", under));
  const gone = new Set([...kind("leftover"), ...kind("running"), ...kind("review"), ...kind("problem"), ...kind("use")].map((n) => n.id).filter((id) => !["p-hub", "p-shop", "u-out-claude"].includes(id)));
  for (const id of [...to("step-of", under), ...runs, ...to("saved-by", runs), "sample"]) gone.add(id);
  s.nodes = s.nodes.filter((n) => !gone.has(n.id)); s.edges = s.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));

  const { atMost: _limit, firstKept: _kept, ...project } = get(SHARED.id);
  s.nodes[s.nodes.indexOf(get(SHARED.id))] = { ...project, startedBy: SHARED.by, keptSinceAnalysis: 0 } as Records["nodes"][number];
  Object.assign(get("codex"), { state: "not here" });
  const hub = get("p-hub"); delete hub["mark"]; Object.assign(hub, { note: "Keeps this window up to date", state: "fine", since: "just now" }); Object.assign(get("p-shop"), { since: "just now" });
  for (const r of kind("request")) {
    r["source"] = String(r["source"]).replace(/^You\b/, SHARED.by); delete r["used"];
    if (r["stage"] === "kept") r["by"] = SHARED.by;
    if (under.has(r.id)) { Object.assign(r, { stage: "ready", holder: SHARED.by }); delete r["turn"]; }
  }
  for (const n of kind("step")) { delete n["seconds"]; n["log"] = []; }
  for (const n of kind("run")) n["took"] = `Not shared. It ran on ${SHARED.by}'s computer`;
  for (const id of ["a-signup", "a-contact"]) get(id)["state"] = "planned";
  saveNews(s, { holder: "You", givenBy: SHARED.by });
}
/** The newsletter, saved by the owner for somebody else to build. */
export function saveNews(s: Records, fields: Record<string, unknown>) {
  Object.assign(s.nodes.find((n) => n.id === "news")!, { said: "Let people join our newsletter from the bottom of every page", ...fields });
  s.nodes.push({ id: "a-news", kind: "ability", label: "Lets visitors join a newsletter", state: "planned", order: 90 });
  s.edges.push({ kind: "ability-of", from: "a-news", to: "shop" }, { kind: "adds", from: "news", to: "a-news" });
}
