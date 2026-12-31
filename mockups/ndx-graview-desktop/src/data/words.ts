import type { Session } from "../ui/session.js";
import type { SketchKind, StageName } from "../domain/schema.js";
import { criteria, sense } from "./asks.js";
import { PLANS, reach } from "./building.js";
import { outcomeOf, pricesAfter, type Built } from "./made.js";
import { foundIn, joinIn, newHere, saveNews, setUpIn } from "./projects.js";
import { TODAY } from "./seed.js";
import type { Prices } from "./shop.js";
import { SKETCHES, sketchFor } from "./sketches.js";

/*
 * WHAT THE ASSISTANT WOULD SAY. A model writes these in the real app; here
 * they are written out, so every path through the prototype reads the same
 * twice.
 */
export type Choice = [string, string, string[]?, string?];
export interface Draft { label: string; plain: string; done: string[]; question?: string; /** An answer, what it means, what it would look like and what it promises. */ options?: Choice[]; part?: string; newPart?: string; newPartOne?: string; adds: string; plan: string[]; sketch?: SketchKind; sketchSays?: string[] }

export const EXAMPLES = ["Let customers order a birthday cake ahead of time", "Add a wish list customers can save products to", "Show which breads are sold out today"];

const title = (said: string) => { const t = said.trim().replace(/[.!?]+$/, ""); return (t[0]?.toUpperCase() ?? "") + t.slice(1, 78); };

/** The project a request is for: its name, the parts it has so far, and what was already changed in it. */
export interface Place { project: { id: string; label: string }; parts: { id: string }[]; kept?: Built[] }
/** What things cost now, with every kept change to a price in it. */
export const pricesNow = (kept: Built[] = []): Prices => pricesAfter([...kept].reverse());

/** What was said, as this project would take it. */
export function understand(said: string, place?: Place): Draft {
  if (place && !place.parts.length) return firstPage(said);
  const d = drafted(said, pricesNow(place?.kept));
  if (!place) return d;
  const { part, ...rest } = d, home = part && !place.parts.some((p) => p.id === part) ? place.parts[0]!.id : part;
  return { ...rest, ...(home ? { part: home } : {}), ...(d.options ? { options: d.options.map(([a, b, ...rest]) => [a, b.replace("my-shop", place.project.label), ...rest] as Choice) } : {}) };
}
/** The first request for something that does not exist yet: one page that works, to build on. */
function firstPage(said: string): Draft {
  const name = title(said).slice(0, 40);
  return {
    label: "Your first page", adds: name, newPart: "The first page", newPartOne: "What people see when they open it.",
    plain: `I'll make one page that works, for “${title(said)}”. You can add to the list, tick things off, and find it all there the next day.`,
    done: ["The page opens and says what it is for.", "Something you add shows up in the list.", "The list is still there after you close it."],
    plan: ["The page, and a list you can add to", "Remembering what you add"],
    sketch: "list", sketchSays: [`+${name}`, "+Add one", "+Add", "+The first thing", "+The second thing", "+And so on"],
  };
}
/** Whether these words say enough to plan from. */
export const drafts = (said: string, place?: Place) => !drafted(said, pricesNow(place?.kept)).plain.startsWith(UNSURE);
const UNSURE = "This is what I know so far:";
function drafted(said: string, prices?: Prices): Draft {
  const s = said.toLowerCase(), plain = sense(said, prices);
  if (plain?.made) return plain.draft;
  if (/dark|night mode/.test(s)) return {
    label: "Dark mode", adds: "Offers a dark mode", part: "shop",
    plain: "I'll give every page a dark version and put a switch in the menu. The shop remembers what each visitor chose.",
    done: ["Pressing the switch turns every page dark.", "The choice is still there after a reload."],
    plan: PLANS["dark"]!, ...SKETCHES["dark"]!,
  };
  if (/track|driver|where .*deliver/.test(s)) return {
    label: "Follow a delivery", adds: "Shows customers where their delivery is", part: "acct",
    plain: "I'll give every delivery a page that says where it is: being baked, on its way or delivered. You or your driver press a button to move it on.",
    done: ["A customer can open the page from their order.", "Pressing the button changes what the customer sees right away.", "Nobody else can open it."],
    plan: ["The page for each delivery", "The button that moves it on"],
    sketch: "list", sketchSays: ["+Where is my order?", "+Order number", "+Find it", "+Being baked", "+On its way", "+Delivered"],
  };
  if (/deliver/.test(s)) return {
    label: "Home delivery", adds: "Delivers orders to the door", part: "pay",
    plain: "I'll add a choice at checkout: pick it up, or have it delivered. You set how far you go and what it costs.",
    done: ["A customer can choose delivery and type an address.", "An address too far away says so before they pay.", "The delivery price is added to the total."],
    plan: ["The choice at checkout, and the address", "How far you go, and what it costs"],
    sketch: "checkout", sketchSays: ["Lemon cake", "$24.00", "+Deliver to 12 Mill Lane", "+$4.00", "Pay $28.00"],
  };
  if (/\bcakes?\b/.test(s) && /birthday|\border|ahead|sell|\bbuy/.test(s)) return {
    label: "Birthday cake orders", adds: "Takes birthday cake orders ahead of time", newPart: "Custom orders", newPartOne: "Customers order something made for them.",
    plain: "I'll add a page where a customer picks a cake, the words on top and a pickup day at least three days away. The order is saved, and you hear about it right away.",
    question: "How should a cake order reach you?", options: [["Email me", "owner@my-shop.example", undefined, "You get an email for every order, the moment it arrives."], ["Keep a list", "Read them in the shop admin", undefined, "Every order is listed in the shop admin, newest first."], ["Both", "Email me and keep a list", undefined, "You get an email for every order, and each one is listed in the shop admin."]],
    done: ["A customer can order a cake for a day at least three days away.", "Days you are closed cannot be picked."],
    plan: ["The page to order a cake", "Pickup days, and the days you are closed", "Telling you about each order"],
    sketch: "choices", sketchSays: ["+Order a birthday cake", "+Pickup day", "+Order this cake", "+Lemon", "+Chocolate", "+Strawberry"],
  };
  if (/wish ?list|save products|favou?rite/.test(s)) return {
    label: "Wish list", adds: "Lets customers save products to a wish list", part: "shop",
    plain: "I'll add a heart to every product. Pressing it saves the product to a list the customer can open from the menu.",
    question: "Do customers need to sign in to keep a list?", options: [["No", "The list stays in their browser", ["+♥", "Sourdough", "Croissant", "Rye", "Lemon cake", "+My list · saved on this device"], "The list is still there the next day, on the same device."], ["Yes", "The list follows them to any device", ["+♥", "Sourdough", "Croissant", "Rye", "Lemon cake", "+Sign in to keep your list"], "The list is there on any device they sign in to."]],
    done: ["Pressing the heart on a product adds it to the list.", "Pressing the heart again takes it off."],
    plan: ["A heart on every product", "The list, and remembering it"],
    sketch: "marks", sketchSays: ["+♥", "Sourdough", "Croissant", "Rye", "Lemon cake"],
  };
  if (/sold.?out|out of stock|run out|ran out/.test(s)) return {
    label: "Sold-out breads", adds: "Shows which breads are sold out today", part: "shop",
    plain: "I'll mark breads that have run out for the day, using the stock numbers you already keep in the shop admin.",
    done: ["A bread with none left is marked “Sold out today”.", "It can't be added to the cart.", "The mark clears when you update the stock."],
    plan: ["The “Sold out today” mark", "Keep sold-out breads out of the cart"],
    sketch: "marks", sketchSays: ["+Sold out today", "Sourdough", "Croissant", "Rye", "Lemon cake"],
  };
  if (/\bcontact (?:us )?(?:page|form)(?: with a (?:short )?form)?(?: (?:that|which|to) emails? me)?[.!? ]*$/.test(s) && !/\b(?:to|on|in|from) the contact\b|n't|broken|remove|hide/.test(s)) return {
    label: "Contact page", adds: "Has a contact form", part: "shop", plain: "I'll add a Contact page with a short form for a visitor's name, email and message, and a link to it in the menu.",
    done: ["Visitors can reach the Contact page from the menu.", "Sending the form emails you the message."], plan: PLANS["contact"]!, ...SKETCHES["contact"]!,
  };
  if (plain) return { ...plain.draft, ...sketchFor(said) };
  const part = /pay|checkout|card|cart|receipt/.test(s) ? "pay" : /sign|account|password|log ?in/.test(s) ? "acct" : /admin|report|export|owner/.test(s) ? "admin" : "shop";
  return {
    label: title(said), adds: title(said), part, plain: `${UNSURE} “${title(said)}”. Say what would be different when it's done, and I can plan it.`,
    done: ["It works the way you described.", "Everything else works the way it did."],
    plan: ["Make the change", "Fit it to the rest of the project"], ...sketchFor(said),
  };
}

/** What the assistant proposes for the ideas nobody has settled yet. An answer can change the sketch. */
interface Shape { plain?: string; done: string[]; options?: Choice[]; plan?: string[] }
export const SHAPES: Record<string, Shape> = {
  fast: {
    options: [
      ["With the card they used last time", "One press, no typing", ["Lemon cake", "$24.00", "+Card ending in 4242", "+Saved", "+Pay in one press"], "A returning customer pays in one press, with the card they used last time."],
      ["With saved details, card typed again", "A little slower, a little safer", ["Lemon cake", "$24.00", "+Card number", "+Address saved", "Pay"], "A returning customer types only their card. The rest is filled in."],
      ["Let them choose", "Ask once, then remember", ["Lemon cake", "$24.00", "+Card ending in 4242", "+Change", "+Pay, and remember this"], "A returning customer chooses once, and the choice is remembered."],
    ],
    done: ["A new customer sees the same checkout as today.", "An order is never charged twice."],
  },
  export: {
    plain: "I'll add a button to the orders page in Shop admin that saves the orders you are looking at as a spreadsheet.",
    done: ["The file opens in Excel, Numbers and Google Sheets.", "It has one row for each order, with the date, the customer and the total.", "Only the owner can download it."],
    plan: ["The button on the orders page", "The file, one row for each order"],
  },
  loyal: {
    plain: "I'll give every customer with an account a card that fills up as they buy, and take the free loaf off the order that completes it.",
    done: ["Every loaf bought while signed in adds a stamp.", "The tenth loaf is free, and the card starts again.", "A canceled order takes its stamp back."],
    plan: ["Count loaves for each customer", "The card on their account page", "The free loaf at checkout"],
  },
};
/** A request that is already here, as the assistant understands it now. */
export function draftOf(r: { id: string; label: string; said?: string; plain?: string; done: string; question?: string; plan?: string[]; part?: { id: string }; sketch?: SketchKind; sketchSays?: string[] }): Draft {
  const shape = SHAPES[r.id];
  return {
    label: r.label, plain: r.plain ?? shape?.plain ?? "", done: r.done ? criteria(r.done) : shape?.done ?? ["It works the way you described."], plan: r.plan ?? shape?.plan ?? ["Make the change", "Fit it to the rest of the project"], adds: "",
    ...(r.question ? { question: r.question, options: shape?.options ?? (drafted(r.label).options ?? (r.said ? drafted(r.said).options : undefined)) ?? [] } : {}), ...(r.part ? { part: r.part.id } : {}), ...(r.sketch ? { sketch: r.sketch, sketchSays: r.sketchSays ?? [] } : {}),
  };
}

/** How to try it. Without steps, the list that was agreed is the way to check it. */
export interface Checking { steps: [string, string?][]; changed: [string, string][] }
export function checking(r: Built, prices?: Prices): Checking {
  const { id, label } = r, { sense: is, feature } = outcomeOf(r, prices), by = (re: RegExp) => re.test(r.answer ?? "");
  if (id === "contact") return { steps: [["Open the shop and choose Contact in the menu."], ["Send the form empty.", "You should see a message asking for your name and email."], ["Fill it in and send.", "A test inbox opens beside the page, so no real email is sent."]], changed: [["A new Contact page", "with name, email and message fields."], ["A Contact link in the menu", "on every page."], ["Messages are emailed to you", "at the address in your shop settings."]] };
  if (id === "signup") return { steps: [["Open Sign up and type a very long email address.", "It should be accepted."], ["Type an address with no @ sign.", "You should see a message that says what is wrong."]], changed: [["The email field takes up to 254 characters", "which is the standard."], ["A clearer message", "when an address is wrong."]] };
  if (feature === "cake") return { steps: [["Order one for tomorrow, then for a Sunday.", "Both should ask for another day. You are closed on Sundays."], ["Order one for next week.", by(/list/i) ? "It should be on the list in the shop admin." : by(/both/i) ? "It should be in the test inbox, and on the list in the shop admin." : "It should arrive in the test inbox."]], changed: [["A new Order a cake page", "with cakes, words on top and a pickup day."], ["You hear about every order", by(/list/i) ? "on a list in the shop admin." : by(/both/i) ? "by email, and on a list in the shop admin." : "by email, the moment it arrives."]] };
  if (feature === "sold") return { steps: [["Look at the seeded rye.", "It should say “Sold out today”, with no way to buy it."], ["Under the shop, say one is left.", "The mark should go, and it can be bought again."]], changed: [["A sold-out mark", "on anything with none left."], ["The cart", "doesn't take what is sold out."]] };
  if (feature === "wish") return { steps: [["Press the heart on a product.", by(/^yes/i) ? "It should ask you to sign in first." : "The heart should fill in."], ["Open Wish list in the menu.", "It should be there. Press the heart again and it is gone."]], changed: [["A heart on every product", "that saves it for later."], ["A wish list page", by(/^yes/i) ? "on every device a customer signs in to." : "kept on the customer's own device."]] };
  if (feature === "news") return { steps: [["Scroll to the bottom of the page and join with your email.", "It should say you're on the list."], ["Try it with a wrong address.", "You should see a message that says what is wrong."]], changed: [["A sign-up box at the bottom", "of every page."], ["A list of who joined", "with a way off it."]] };
  if (feature === "dark") return { steps: [["Press the sun in the shop's menu.", "Every page should turn dark."], ["Reload the page.", "It should stay dark."]], changed: [["A light and dark switch in the menu", "on every page."], ["The choice is remembered", "on that device."]] };
  if (is) return is.check;
  return { steps: [], changed: [[label, "is in, the way it was agreed."], ["Everything else", "works the way it did."]] };
}

export interface Line { said: string; by: "test" | "you" | "not yet" }
/** Only somebody looking at it can say. */
const EYES = /\blooks?\b|easy to read|can be read|\bfits\b|first version|\bbigger\b/i;
/** Each line that was agreed, and who can say it is true: a test, or only the person who asked. */
export function agreed(r: Built, prices?: Prices): Line[] {
  const { sense: is, was, unseen } = outcomeOf(r, prices), d = r.source?.startsWith("You · just now") && r.said ? drafted(r.said, prices) : undefined;
  /** Every line the plan wrote itself. Anything else is in somebody's own words. */
  const planned = d?.label === r.label ? [...d.done, ...(d.options ?? []).flatMap((o) => o[3] ?? [])] : undefined;
  const lines = criteria(r.done), now = was && is ? [...is.draft.done, ...lines.filter((x) => !was.draft.done.includes(x))] : lines, sure = new Set([...(planned ?? now), ...(is?.draft.done ?? [])]);
  return [
    ...now.map((said, i): Line => ({ said, by: r.trouble && i === now.length - 1 ? "not yet" : EYES.test(said) || !sure.has(said) || (is?.own && said === is.draft.done[0]) ? "you" : "test" })),
    ...unseen.map((x): Line => ({ said: `Your tweak: ${x}`, by: "you" })),
  ];
}

export interface Way { label: string; primary?: boolean; does: string; said: string }
export const STORIES: Record<string, { text: string; ways: Way[] }> = {
  claude: {
    text: "Claude stopped answering at 9:41. The reason: this computer was signed out of Claude.\n\nYour build “Fix the sign-up error” is paused at step 2 of 3. Your project is safe at the 9:38 save point, and the finished changes are kept.\n\nWhat would you like to do?",
    ways: [{ label: "Sign in to Claude", primary: true, does: "claude:connected", said: "Signed in. “Fix the sign-up error” picked up again at step 2." }, { label: "Continue with Codex", does: "claude:connected", said: "Switched this build to Codex. It restarted step 2 from your save point." }, { label: "Pause for now", does: "", said: "Paused. Your project is at the 9:38 save point. Start it again from Home whenever you like." }],
  },
  codex: {
    text: "Codex has used up its allowance for now and won't take new work until 3:40 pm.\n\nWhat was running on it is paused, and nothing was lost.",
    ways: [{ label: "Use Claude instead", primary: true, does: "codex:connected", said: "Moved the work to Claude. It carries on from the last save point." }, { label: "Wait until 3:40 pm", does: "", said: "Okay. It starts again at 3:40 pm, and I'll tell you when it's ready." }],
  },
};

/** How to check the first page of something new. */
export const FIRST_PAGE: Checking = { steps: [["Type something and press Add.", "It should show up in the list."], ["Tick it off.", "It should be crossed out."]], changed: [["Your first page", "with a list you can add to."], ["It remembers", "what you add, on this computer."]] };
/** About how long a build of this many steps takes, in minutes. */
export const minutes = (steps: number) => Math.max(3, Math.round(steps * 3.5));

/* ------------------------------------------------------------ the tour */

type Seed = { nodes: ({ id: string } & Record<string, unknown>)[]; edges: { kind: string; from: string; to: string }[] };
export interface Scene { title: string; said: string; path: string; seed?: (s: Seed) => void; session?: Partial<Session> }
const node = (s: Seed, id: string, patch: Record<string, unknown>) => Object.assign(s.nodes.find((n) => n.id === id)!, patch);

/** Four builds at once, each at a different stage: two on Claude, one on Codex, one waiting for a slot. */
function several(s: Seed) {
  const steps = (id: string, list: string[], done: number, to?: StageName, by = "claude") => list.forEach((label, order) => {
    const at = `${id}-s${order + 1}`; s.nodes.push({ id: at, kind: "step", label, order, log: [], state: order < done ? "done" : order === done && to ? "working" : "next", ...(order < done ? { seconds: 190 + order * 24 } : {}) }); s.edges.push({ kind: "step-of", from: at, to: id });
    if (order < done) reach(s, at, "saving", { by, from: 9 * 3600 + 30 * 60 }); else if (order === done && to) reach(s, at, to, { by, other: by === "codex" ? "claude" : "codex" });
  });
  const run = (id: string, ai: string) => { s.nodes.push({ id: `${id}-run`, kind: "run", label: "Build", took: "so far", state: "working" }); s.edges.push({ kind: "run-of", from: `${id}-run`, to: id }, { kind: "run-by", from: `${id}-run`, to: ai }); };
  node(s, "dark", { stage: "building", turn: 2, used: 0.002 }); node(s, "a-dark", { state: "building" });
  steps("dark", PLANS["dark"]!, 0, "reviewing", "codex"); run("dark", "codex");
  s.nodes.push({ id: "holiday", kind: "request", label: "Holiday opening hours", said: "Show our holiday hours", stage: "building", ...SKETCHES["holiday"], done: "Visitors see the holiday hours from December 20.", priority: "Medium", source: "You · today · typed on Home", size: 3, order: 40, turn: 3, used: 0.005 });
  s.edges.push({ kind: "about", from: "holiday", to: "shop" });
  steps("holiday", ["Set holiday hours in the shop admin", "Show them on the home page", "Go back to the usual hours after"], 2, "testing"); run("holiday", "claude");
  node(s, "gift", { stage: "building", turn: 4 }); node(s, "a-gift", { state: "building" });
  steps("gift", PLANS["gift"]!, 0); run("gift", "claude");
}
/** The sample's own build, opened at one stage of its second step. */
const signupAt = (to: StageName, how: { all?: boolean; failed?: boolean; undone?: boolean } = {}) => (s: Seed) => {
  const mine = (x: string) => x.startsWith("signup-2-v");
  s.nodes = s.nodes.filter((n) => !mine(n.id)); s.edges = s.edges.filter((e) => !mine(e.from) && !mine(e.to));
  reach(s, "signup-2", to, how);
};
const signedOut = (s: Seed) => { several(s); node(s, "claude", { state: "signed out" }); };
/** The sign-up build finished, with one fix taken back along the way and one review that never came. */
const leftOver = (s: Seed) => {
  signupAt("saving", { undone: true })(s); reach(s, "signup-3", "saving", { failed: true });
  for (const id of ["signup-2", "signup-3"]) {
    node(s, id, { state: "done", seconds: 196 });
    s.nodes.push({ id: `s-${id}`, kind: "save", ref: id === "signup-2" ? "e81b4d0" : "39fa6c2", label: String(s.nodes.find((n) => n.id === id)!["label"]) }); s.edges.push({ kind: "saved-by", from: `s-${id}`, to: "signup-run" });
  }
  node(s, "signup", { stage: "trying", used: 0.015 });
};
const trouble = (s: Seed) => {
  s.nodes.push({ id: "contact-3-v4-p1", kind: "problem", label: "Messages have nowhere to go", where: "Shop settings", state: "later", why: "The shop has no email address yet.", order: 0 }); s.edges.push({ kind: "raised-by", from: "contact-3-v4-p1", to: "contact-3-v4" });
  node(s, "contact", { trouble: "Messages have nowhere to go yet.", troubleWhy: "The form works, but your shop settings have no email address, so anything customers send would be lost." });
};
/** An expensive week: my-shop has used all of the half it was given. */
const atLimit = (s: Seed) => { node(s, "contact", { used: 0.14 }); node(s, "logo", { used: 0.12 }); node(s, "hours", { used: 0.09 }); node(s, "signup", { used: 0.085 }); node(s, "u-shop-claude", { share: 0.065 }); };
/** Everybody together used all of it, most of it outside n-dx, so Claude has stopped answering. */
const usedUp = (s: Seed) => {
  node(s, "contact", { used: 0.12 }); node(s, "logo", { used: 0.1 }); node(s, "hours", { used: 0.06 }); node(s, "signup", { used: 0.05 }); node(s, "u-shop-claude", { share: 0.04 });
  node(s, "u-sample-claude", { share: 0.11 }); node(s, "u-out-claude", { share: 0.52 }); node(s, "claude", { state: "at its limit", until: "Monday at 9:00 am", windowLeft: 0 });
};
const cleaned = (s: Seed) => {
  for (const id of ["servers", "analyzes", "copies", "holds"]) node(s, id, { state: "cleaned" });
  const gone = new Set(["p-servers", "p-analyzes"]);
  s.nodes = s.nodes.filter((n) => !gone.has(n.id)); s.edges = s.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
};
const adder = (s: Seed) => (id: string, kind: string, fields: Record<string, unknown>, ties: Record<string, string> = {}) => { s.nodes.push({ id, kind, ...fields }); for (const [edge, at] of Object.entries(ties)) s.edges.push({ kind: edge, from: id, to: at }); };
/** Writes down a build that went from its first step to its last, with one AI and nothing raised twice. */
function finished(s: Seed, id: string, plan: string[]) {
  const put = adder(s);
  put(`${id}-run`, "run", { label: "Build", took: "6m 52s", state: "finished" }, { "run-of": id, "run-by": "claude" });
  plan.forEach((label, order) => {
    put(`${id}-s${order + 1}`, "step", { label, state: "done", seconds: 214 - order * 16, order, log: [] }, { "step-of": id });
    put(`s-${id}-${order + 1}`, "save", { ref: ["8c1f0a3", "d47b92e", "51e6c08"][order]!, label }, { "saved-by": `${id}-run` });
    reach(s, `${id}-s${order + 1}`, "saving", { other: "", from: 9 * 3600 + 30 * 60 + order * 214 });
  });
}
/** The practice shop on its first day, with one request already as far as `to`. */
const practiced = (to?: "trying" | "kept", said = "Let visitors switch the shop to dark") => (s: Seed) => {
  const f = foundIn("practice"), d = understand(said, { project: f, parts: f.parts });
  setUpIn(s as never, f);
  if (!to) return;
  const put = adder(s);
  put("a-first", "ability", { label: d.adds, state: to === "kept" ? "works" : "building", order: 90 }, { "ability-of": d.part! });
  put("first", "request", { label: d.label, said, plain: d.plain, done: d.done.join(" "), stage: to, priority: "Medium", source: "You · today · typed on Home", size: d.plan.length, order: 0, plan: d.plan, sketch: d.sketch, sketchSays: d.sketchSays, used: d.plan.length * 0.004, turn: 1, ...(to === "kept" ? { keptOn: TODAY } : {}) }, { about: d.part!, adds: "a-first" });
  finished(s, "first", d.plan);
  if (to === "kept") node(s, f.id, { firstKept: TODAY });
};
/** Something asked for in my-shop in these words, built and waiting to be tried, or kept. */
export const asked = (said: string, to: "trying" | "kept" = "trying", answer?: string) => (s: Seed) => {
  const d = drafted(said), put = adder(s), done = [...(d.options?.find((o) => o[0] === answer)?.[3] ? [d.options.find((o) => o[0] === answer)![3]!] : []), ...d.done];
  put("asked", "request", { label: d.label, said, plain: d.plain, done: done.join(" "), stage: to, priority: "Medium", source: "You · just now", size: d.plan.length, order: 60, plan: d.plan, sketch: d.sketch, sketchSays: d.sketchSays, used: d.plan.length * 0.004, turn: 9, ...(answer ? { answer } : {}), ...(to === "kept" ? { keptOn: TODAY } : {}) }, { about: "shop" });
  finished(s, "asked", d.plan);
};
/** A teammate's copy of my-shop, with what was saved for them as far as `to`. */
type Reply = "added" | "asked" | "left out";
export const joined = (to?: "trying" | "kept" | "sent", reply?: Reply, says?: string) => (s: Seed) => {
  joinIn(s as never);
  if (!to) return;
  const done = to !== "trying";
  node(s, "news", { stage: done ? "kept" : "trying", used: 0.008, turn: 1, ...(done ? { keptOn: TODAY } : {}), ...(to === "sent" ? { sentTo: "Alex", ...(reply ? { reply } : {}), ...(says ? { replySays: says } : {}) } : {}) });
  node(s, "a-news", { state: done ? "works" : "building" });
  finished(s, "news", PLANS["news"]!);
  if (done) node(s, "my-shop", { firstKept: TODAY });
};
/** The owner's copy, with what a teammate sent as far as `how` says. A summary of their reviews comes with it; how long things took does not. */
export const arriving = (how: { tested?: boolean; overlaps?: string; wouldRun?: string; reply?: Reply; says?: string } = {}) => (s: Seed) => {
  const { reply, says } = how, added = reply === "added";
  saveNews(s as never, reply === "asked" ? { holder: "Sam" } : {});
  node(s, "news", { stage: !reply ? "arrived" : added ? "kept" : "ready", from: "Sam", ...(how.tested || added ? { testedHere: true } : {}), ...(how.wouldRun ? { wouldRun: how.wouldRun } : {}), ...(reply ? { reply } : {}), ...(says ? { replySays: says } : {}), ...(added ? { keptOn: TODAY } : {}) });
  if (added) node(s, "a-news", { state: "works" });
  if (reply && !added) return;
  finished(s, "news", PLANS["news"]!);
  const its = s.nodes.filter((n) => /^news-s\d/.test(n.id));
  for (const n of its) delete n["seconds"];
  for (const n of its.filter((x) => x["kind"] === "step")) n["log"] = [];
  node(s, "news-run", { took: "Not shared. It ran on Sam's computer" });
  if (how.overlaps) s.edges.push({ kind: "overlaps", from: "news", to: how.overlaps });
};
/** Opens on another project, the way its own address would. */
export function openOn(s: Seed, id: string, ready: boolean) {
  if (id === "sample") practiced(ready ? "trying" : undefined)(s); else setUpIn(s as never, foundIn("folder"));
  const other = foundIn(id === "sample" ? "folder" : "practice");
  s.nodes.push({ id: other.id, kind: "project", label: other.label, summary: other.summary, users: other.users, runsOn: other.runsOn, open: false, keptSinceAnalysis: 0 });
}
const say = (said: string) => `/ask?say=${encodeURIComponent(said)}`;
const why = (used?: string) => [{ who: "guide" as const, text: STORIES["claude"]!.text, about: "claude", ...(used ? { used } : {}) }];

export const SCENES: Scene[] = [
  { title: "First visit", said: "One open step at a time. The AI was found, so you pick a project and say yes once.", path: "/welcome", seed: (s) => newHere(s as never) },
  { title: "Home", said: "An ask box, a strip that only appears when something needs you, and three lists.", path: "/" },
  { title: "Ask", said: "Your request in plain terms, one question at most, and a drafted “Done when”.", path: `/ask?say=${encodeURIComponent(EXAMPLES[0]!)}` },
  { title: "Building", said: "Rex builds one step at a time. Below, the five stages every step goes through.", path: "/building/signup" },
  { title: "Building: a look first", said: "It reads what is there before it changes anything.", path: "/building/signup", seed: signupAt("looking") },
  { title: "Building: the reviewers drill in", said: "Three at once, none seeing the others. The screen knows how many are done, not which, and not what they found.", path: "/building/signup", seed: signupAt("reviewing") },
  { title: "Building: what they raised", said: "Everything comes back together, once all three are done. Not all of it is real.", path: "/building/signup", seed: signupAt("reviewing", { all: true }) },
  { title: "Building: the fix", said: "One fresh session answers all of it, then the tests run again.", path: "/building/signup", seed: signupAt("fixing") },
  { title: "Building: checking the fix", said: "One last reviewer reads only what the fix changed.", path: "/building/signup", seed: signupAt("checking") },
  { title: "Building: a second opinion", said: "The other AI reads all of it. Only when you have two connected.", path: "/building/signup", seed: signupAt("second opinion") },
  { title: "Building: every test", said: "Lamps light as the tests pass. The count is the real one.", path: "/building/signup", seed: signupAt("testing") },
  { title: "Building: the step is saved", said: "Each step is saved as its own change, then the next one starts.", path: "/building/signup", seed: signupAt("saving") },
  { title: "Building: a reviewer never answered", said: "The other two still count, and the page says it was two, not three.", path: "/building/signup", seed: signupAt("reviewing", { all: true, failed: true }) },
  { title: "Building: the fix is undone", said: "If a fix does not hold, it is taken back. The step's own work is kept and the problems are left for you.", path: "/building/signup", seed: signupAt("checking", { undone: true }) },
  { title: "A result is ready", said: "The notice, the sidebar and the strip on Home all say the same thing.", path: "/", session: { notices: ["try-contact"] } },
  { title: "Result", said: "Good news takes one line. The page is the thing to try, what changed, and the decision.", path: "/result/contact" },
  { title: "Result, and how it came together", said: "Five short sentences, one press away: asked, built, reviewed, tested, saved.", path: "/result/contact", session: { showing: { "result-details": true } } },
  { title: "Result with a problem", said: "Only what could change the decision gets room, with the way to fix it.", path: "/result/contact", seed: trouble },
  { title: "Result with something left for you", said: "A fix that did not hold is never behind a green tick. It is named, with the way to fix it.", path: "/result/signup", seed: leftOver },
  { title: "An ordinary request", said: "A price is a price: what it is now, what it will be, and where it shows.", path: say("Put the sourdough up to $9") },
  { title: "One fact is missing", said: "It asks for that one fact, instead of saying your own words back.", path: say("Can the site say we're closed over the holidays") },
  { title: "It can't tell what you mean", said: "Then it says so. Your answer becomes the first line it is checked against.", path: say("Karen keeps returning things after a month, can you stop her") },
  { title: "You asked a question", said: "A question gets an answer. Nothing is planned and nothing is built.", path: say("Can my customers see my changes yet?") },
  { title: "Result: a new price", said: "The new price is really in the shop, and the list you agreed is ticked off by tests.", path: "/result/asked", seed: asked("Put the sourdough up to $9") },
  { title: "Result: something only you can check", said: "A line no test can judge is yours to tick, and the page never says all checks passed.", path: "/result/asked", seed: asked("Can the site say we're closed over the holidays — December 24 to January 1") },
  { title: "Result: quicker on a phone", said: "Nothing looks different, so the times are there to see.", path: "/result/asked", seed: asked("The website is really slow on my phone") },
  { title: "Result: not drawn here", said: "Where this prototype can't show a change, it says so over the shop.", path: "/result/asked", seed: asked("Let customers sort products by price") },
  { title: "Taking out something you kept", said: "It asks first, in the same place, and says it can be put back.", path: "/result/card", session: { asking: "card" } },
  { title: "Just undone", said: "The message stays until you answer it. Put it back is one press away.", path: "/pending", seed: (s) => node(s, "contact", { stage: "out", outWas: "trying" }), session: { took: { ids: ["contact"] } } },
  { title: "A build you stopped", said: "What was built is set aside, and can carry on from there.", path: "/result/signup", seed: (s) => node(s, "signup", { stage: "out", outWas: "building" }) },
  { title: "Correcting what n-dx wrote", said: "Each line has a way to put it right. It changes the description, never the code.", path: "/about?correct=1" },
  { title: "Several builds at once", said: "The Building list grows, and each card names the AI doing the work.", path: "/", seed: several },
  { title: "All builds", said: "Each build at the stage it is in, on its own copy, so they do not collide.", path: "/building", seed: several },
  { title: "An AI gets blocked", said: "Claude is signed out. Its builds pause, the Codex build carries on, and you are told.", path: "/building", seed: signedOut, session: { notices: ["claude"] } },
  { title: "The Guide explains", said: "What happened, what was kept, and three ways forward. It works without the blocked AI.", path: "/building", seed: signedOut, session: { guide: true, log: why() } },
  { title: "Guide, full size", said: "Conversations on the left, the thread in the middle, one box to type in.", path: "/building", seed: signedOut, session: { guide: true, wide: true, rail: true, log: why() } },
  { title: "Chatting with the Guide", said: "Answers arrive with live cards, and a request typed here becomes a build.", path: "/", seed: several, session: { guide: true, wide: true, rail: true, log: [{ who: "you", text: "What is building right now?" }, { who: "guide", text: "Here is everything in progress.", card: "builds" }, { who: "you", text: "Add a wish list customers can save products to" }, { who: "guide", text: "Here is what I understood. Check it, then start it or keep it for later.", card: "draft", draft: "Add a wish list customers can save products to" }] } },
  { title: "A fresh conversation", said: "One question and a few suggestions, the way a chat app opens.", path: "/", session: { guide: true, wide: true, rail: true } },
  { title: "Resolved", said: "One press signed back in. The builds went on and the notice cleared itself everywhere.", path: "/building", seed: several, session: { guide: true, log: [...why("Sign in to Claude"), { who: "you", text: "Sign in to Claude" }, { who: "guide", text: STORIES["claude"]!.ways[0]!.said }] } },
  { title: "First open, after setup", said: "The owner confirms or corrects what n-dx understood, once.", path: "/about", seed: (s) => setUpIn(s as never, foundIn("folder")), session: { first: "owner" } },
  { title: "First open, for a teammate", said: "What it is, where to start, who has what and what changed. The first card is what Alex saved for them.", path: "/about", seed: joined() },
  { title: "The project menu", said: "The project's name in the title bar opens About and the other projects.", path: "/", session: { menu: true } },
  { title: "What is this project?", said: "One page for owners and newcomers: what it is, what it does, what changed lately and where to be careful.", path: "/about" },
  { title: "One part of the product", said: "What this part does in plain statements, marked only where something is under way.", path: "/about/acct" },
  { title: "The n-dx records, on request", said: "The plan, every request and the analysis open as Graview's own pages.", path: "/about", session: { showing: { records: true } } },
  { title: "Pending work", said: "Everything not built yet. A sketch of each, and the numbered ones build in that order.", path: "/pending" },
  { title: "One pending item", said: "Its sketch grows, with when it counts as done and where it came from.", path: "/pending", session: { showing: { "p-gift": true } } },
  { title: "Shaping an idea", said: "What n-dx understood, with a sketch, so a mix-up is caught before anything is built.", path: "/ask/export" },
  { title: "Pending work as a map", said: "The same sketches, a lane for each part, with what waits on what.", path: "/pending?view=map" },
  { title: "Keeping a result", said: "Press Keep it: the block lands on the product map.", path: "/result/contact?kept=1", seed: (s) => { node(s, "contact", { stage: "kept", keptOn: "2026-12-10" }); node(s, "a-contact", { state: "works" }); } },
  { title: "Something you kept", said: "The same short story, weeks later, with Undo still there.", path: "/result/card", session: { showing: { "result-details": true } } },
  { title: "What changed, and when", said: "Each change, by date, and where it landed. Watch it grow plays them from the first to the last.", path: "/about/changes" },
  { title: "Project health", said: "What is worth fixing first, then how the code is organized.", path: "/health" },
  { title: "One part of the code", said: "What it is, which part of the product it serves, and what relies on it.", path: "/health?code=c-payments" },
  { title: "Where a part lives", said: "Pick a part of the product and its code lights up, with what it shares and why that matters.", path: "/health?part=pay" },
  { title: "Fixing it automatically", said: "One press starts the fixes. Each is a normal build you can keep or undo.", path: "/health", session: { showing: { "fix-all": true } } },
  { title: "This computer", said: "One tree: n-dx, each project and each build. Whatever nothing owns is at the top.", path: "/computer", session: { leftovers: true, notices: ["leftovers"] } },
  { title: "Ports", said: "The same by port, the quickest way to spot two servers for one project.", path: "/computer?view=ports", session: { leftovers: true } },
  { title: "Worktrees", said: "The 49 copies on disk, by whether they can go. Work that exists nowhere else is never offered.", path: "/computer?view=worktrees", session: { leftovers: true } },
  { title: "Cleanup: choose", said: "Safe is selected for you, some are your call, and the only copy of work can't be picked.", path: "/computer/clean-up", session: { leftovers: true } },
  { title: "Cleanup: preview", said: "Exactly what will happen and what will not, before anything is touched.", path: "/computer/clean-up?step=preview", session: { leftovers: true } },
  { title: "Cleanup: done", said: "A plain report, including what was skipped and why.", path: "/computer/clean-up?step=done", seed: cleaned },
  { title: "After cleanup", said: "Memory and ports are back, and what needs a decision is still listed.", path: "/computer", seed: cleaned },
  { title: "Extending the sidebar", said: "Sections fold, move and hide. More can be added.", path: "/", seed: several, session: { picking: true, shown: ["needs", "projects", "building", "ai", "computer"] } },
  { title: "Sidebar as a rail", said: "Collapsed, it keeps the one number that matters: how many things need you.", path: "/", session: { rail: true } },
  { title: "Usage this week", said: "One plan, every project on it, and a handle for the most each can use. Drag one.", path: "/usage" },
  { title: "A project reaches its limit", said: "What is started finishes, new builds wait, and the rest of the plan is still yours.", path: "/", seed: atLimit, session: { notices: ["limit"] } },
  { title: "The week's plan is used up", said: "The build pauses where it is. Wait, or go on with another AI.", path: "/usage", seed: usedUp },
  { title: "First visit: signed out", said: "Claude is on this computer but nobody is signed in. One button, no terminal.", path: "/welcome", seed: (s) => newHere(s as never, "signed out") },
  { title: "First visit: no AI yet", said: "Nothing to build with. Pick the one you already pay for, and the page notices when it is there.", path: "/welcome", seed: (s) => newHere(s as never, "not here") },
  { title: "Setting up the practice shop", said: "The map fills in as n-dx reads. It is the same map you will see grow later.", path: "/welcome", seed: practiced(), session: { settingUp: "practice" } },
  { title: "The first change", said: "Three small things worth asking for, or your own words. A line at the top says where you are.", path: "/", seed: practiced() },
  { title: "First change: try it", said: "It is built. Use it, then keep it or undo it.", path: "/result/first", seed: practiced("trying") },
  { title: "First change: kept", said: "It lands on the map, and the next door is your own project.", path: "/result/first?kept=1", seed: practiced("kept") },
  { title: "First visit: your own folder", said: "Choose a folder. Something too big, like the Desktop, is caught here and not later.", path: "/welcome?way=folder", seed: (s) => newHere(s as never) },
  { title: "First visit: from nothing", said: "A name and one sentence. That sentence is already the first request.", path: "/welcome?way=new", seed: (s) => newHere(s as never) },
  { title: "Joining a project a teammate set up", said: "Choose the folder, or paste the link you were sent. It knows somebody already did the setup.", path: "/welcome?way=folder", seed: (s) => newHere(s as never), session: { shared: true } },
  { title: "A teammate's Home", said: "The same three places to start. Alex's builds, usage and leftovers are not here, because they are not theirs.", path: "/", seed: joined() },
  { title: "A teammate's first change: try it", said: "Trying it touches only their own copy.", path: "/result/news", seed: joined("trying") },
  { title: "A teammate's first change: kept", said: "It says plainly that nobody else has it yet, and offers to send it.", path: "/result/news?kept=1", seed: joined("kept") },
  { title: "A teammate's first change: sent", said: "Alex has it to try. Their own copy keeps it either way.", path: "/result/news?kept=1", seed: joined("sent") },
  { title: "A teammate sends you a change", said: "Sam is waiting to hear, so it comes first. This is Alex's computer again.", path: "/", seed: arriving() },
  { title: "Told while you do something else", said: "It says who, and it can wait. It stays under Needs you.", path: "/building/signup", seed: arriving(), session: { notices: ["sent-news"] } },
  { title: "From a teammate: before you try it", said: "What it is and whether it fits. Nothing of Sam's runs here until you press Try it.", path: "/result/news", seed: arriving() },
  { title: "From a teammate: trying it", said: "The real thing, in a separate copy, already tested with what you have.", path: "/result/news", seed: arriving({ tested: true }) },
  { title: "From a teammate: in the way of yours", said: "Two changes in one place. The two get fitted together before anybody has to choose.", path: "/result/news", seed: arriving({ overlaps: "contact" }) },
  { title: "From a teammate: it would run something new", said: "The one thing about a change that could reach past the project, said in plain sight.", path: "/result/news", seed: arriving({ wouldRun: "npx mail-preview" }) },
  { title: "From a teammate: added", said: "It lands on the map for everybody, and Sam is told. Undo still works.", path: "/result/news?kept=1", seed: arriving({ reply: "added" }) },
  { title: "From a teammate: sent back", said: "In your words, to the person who made it. They change it on their own plan.", path: "/result/news", seed: arriving({ reply: "asked", says: "Make the button say Sign me up" }) },
  { title: "What the teammate hears: added", said: "Good news, said once. Nothing to do.", path: "/", seed: joined("sent", "added") },
  { title: "What the teammate hears: a change", said: "What was asked for, and one button to build it.", path: "/result/news", seed: joined("sent", "asked", "Make the button say Sign me up") },
  { title: "What the teammate hears: left out", said: "Why, in the owner's words. Nothing is taken away from them.", path: "/", seed: joined("sent", "left out", "We start with a paper list at the counter") },
  { title: "Ask: a clear one", said: "Your words, what n-dx would do, and a picture. Nothing to answer.", path: `/ask?say=${encodeURIComponent(EXAMPLES[2]!)}` },
  { title: "Ask: one question", said: "The answer changes the picture and what gets checked, so you can see it was heard.", path: `/ask?say=${encodeURIComponent(EXAMPLES[1]!)}` },
  { title: "Ask: too little to go on", said: "No plan and no Build now, because either would be a guess.", path: `/ask?say=${encodeURIComponent("Make it better")}` },
  { title: "Ask: several things at once", said: "Each on its own and in order. What the shop already does is left out.", path: `/ask?say=${encodeURIComponent("Let people order cakes for delivery, pay by card and track the driver")}` },
  { title: "Ask: already built", said: "Building it twice is the easiest waste to stop.", path: `/ask?say=${encodeURIComponent("Add a contact page")}` },
  { title: "Ask: it already does this", said: "Shown where it lives, so nobody has to take our word for it.", path: `/ask?say=${encodeURIComponent("Let customers pay by card")}` },
];
