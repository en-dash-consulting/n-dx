/*
 * my-shop: A MADE-UP BAKERY'S ONLINE SHOP. No customer's, and nobody's real
 * project. The same shop the first prototype used, as records instead of
 * markup, with the places the two disagreed settled: the contact page is
 * "ready to try" wherever it is mentioned, until somebody keeps it.
 */
import { SKETCHES } from "./sketches.js";
import { PLANS, reach } from "./building.js";

export const TODAY = "2026-12-10"; // a Thursday
export const NOW = `${TODAY}T09:42`;

type N = { id: string; kind: string } & Record<string, unknown>;
type E = { kind: string; from: string; to: string };

const nodes: N[] = [];
const edges: E[] = [];
const put = (kind: string, id: string, fields: Record<string, unknown>, links: Record<string, string | readonly string[]> = {}) => {
  nodes.push({ id, kind, ...fields });
  for (const [edge, to] of Object.entries(links)) for (const one of typeof to === "string" ? [to] : to) edges.push({ kind: edge, from: id, to: one });
};

put("project", "my-shop", {
  label: "my-shop",
  summary: "An online shop for a small bakery. Customers browse products, pay by card and get a receipt by email. The owner manages products and orders from an admin page.",
  users: "Customers, and the shop owner", runsOn: "A website, with a database and an email service", checkedBy: "Dana on December 2",
  open: true, atMost: 0.5, keptSinceAnalysis: 3, firstKept: "2026-10-12",
}, { "builds-with": "claude" });
put("project", "sample", {
  label: "practice-shop", summary: "A small shop website made for practice.", users: "Anyone learning n-dx", runsOn: "This computer",
  open: false, atMost: 0.2, keptSinceAnalysis: 0,
});

/* ---- the code, in three layers */
export const CODES: [string, string, number, string, string][] = [
  ["storefront", "Storefront", 48, "seen", "The pages customers browse."],
  ["checkout", "Checkout", 31, "seen", "Cart, payment steps and receipts."],
  ["accounts", "Accounts", 22, "seen", "Sign-up, sign-in and order history."],
  ["admin", "Admin", 36, "seen", "The owner's pages for products, orders and settings."],
  ["catalog", "Catalog", 27, "underneath", "Products, categories and search."],
  ["payments", "Payments", 14, "underneath", "Talks to the card payment service."],
  ["shared", "Shared parts", 38, "shared", "Buttons, forms and helpers used everywhere."],
  ["data", "Database access", 19, "shared", "Reads and writes the shop's data."],
];
export const RELIES: Record<string, string[]> = {
  storefront: ["catalog", "shared"], checkout: ["payments", "catalog", "shared"], accounts: ["data", "shared"],
  admin: ["catalog", "data", "shared"], catalog: ["data"], payments: ["data", "checkout"],
};
CODES.forEach(([id, label, files, tier, one], order) => put("code", `c-${id}`, { label, one, files, tier, order }, { "relies-on": (RELIES[id] ?? []).map((x) => `c-${x}`) }));

/* ---- the product */
export const PARTS: [string, string, string, string[], string[], [string, string, string][]][] = [
  ["shop", "Shop front", "Customers browse products and read about the shop.", ["storefront", "catalog", "shared"], ["Pages load in under 2 seconds on a phone", "Prices always include tax"], [
    ["photos", "Shows products with photos, prices and stock", "works"],
    ["search", "Lets customers search and filter by category", "works"],
    ["hours", "Shows opening hours on the home page", "works"],
    ["dark", "Offers a dark mode", "planned"],
    ["contact", "Has a contact page that emails the owner", "building"],
  ]],
  ["pay", "Checkout", "Customers pay and get a receipt.", ["checkout", "payments", "shared"], ["Card details never touch our servers", "An order is never charged twice"], [
    ["card", "Takes card payments", "works"],
    ["receipt", "Emails a receipt after every order", "works"],
    ["discount", "Applies discount codes", "works"],
    ["gift", "Accepts gift cards", "planned"],
  ]],
  ["acct", "Accounts", "Customers sign up, sign in and see past orders.", ["accounts", "data", "shared"], ["Passwords are never stored in readable form"], [
    ["signup", "Lets anyone sign up with an email address", "building"],
    ["reset", "Lets customers reset a forgotten password", "works"],
    ["past", "Shows a customer their past orders", "works"],
  ]],
  ["admin", "Shop admin", "The owner manages products, orders and settings.", ["admin", "data", "shared"], ["Only the owner can sign in here"], [
    ["products", "Add, edit and hide products", "works"],
    ["orders", "See and refund orders", "works"],
    ["settings", "Change shop settings such as the contact address", "works"],
    ["sales", "Weekly sales summary by email", "planned"],
  ]],
];
PARTS.forEach(([id, label, one, lives, rules, does], order) => {
  put("part", id, { label, one, order }, { "lives-in": lives.map((x) => `c-${x}`) });
  does.forEach(([key, text, state], at) => put("ability", `a-${key}`, { label: text, state, order: at }, { "ability-of": id }));
  rules.forEach((text, at) => put("rule", `r-${id}-${at}`, { label: text }, { "rule-of": id }));
});

/* ---- the AIs */
put("assistant", "claude", { label: "Claude", state: "connected", role: "Used for builds", began: "2026-12-07T09:00", resets: "2026-12-14T09:00", windowLeft: 0.62 });
put("assistant", "codex", { label: "Codex", state: "connected", role: "Second opinions, and builds when you choose it", began: "2026-12-05T15:00", resets: "2026-12-12T15:00", windowLeft: 0.9 });
/* What the week's plans went on besides builds. With the builds below, 12% of each. */
([["shop-claude", "Reading the project and answering in the Guide", 0.025, "claude", "my-shop"], ["sample-claude", "Reading the project", 0.01, "claude", "sample"], ["out-claude", "Claude outside n-dx", 0.04, "claude"], ["shop-codex", "Second opinions", 0.05, "codex", "my-shop"], ["out-codex", "Codex outside n-dx", 0.07, "codex"]] as const)
  .forEach(([id, label, share, of, by]) => put("use", `u-${id}`, { label, share }, { "use-of": of, ...(by ? { "use-by": by } : {}) }));

/* ---- what the analysis found */
put("finding", "loop", { label: "Checkout and Payments depend on each other in a loop", why: "A change to either one can break the other, which makes both risky to touch.", fix: "Untangle Payments from Checkout", weight: "serious", state: "open" }, { "found-in": ["c-payments", "c-checkout"] });
put("finding", "grab", { label: "Shared parts has become a catch-all", why: "38 files with little in common. A change here ripples into every part of the shop.", fix: "Split Shared parts by purpose", weight: "worth a look", state: "open" }, { "found-in": "c-shared" });
put("finding", "tests", { label: "Product search has no automatic tests", why: "Nothing would catch it if search stopped working.", fix: "Add tests for product search", weight: "worth a look", state: "open" }, { "found-in": "c-catalog" });

/* ---- requests */
type R = { label: string; said?: string; stage: string; done: string; priority: string; source: string; size: number } & Record<string, unknown>;
let order = 0;
const ask = (id: string, r: R, links: Record<string, string | readonly string[]> = {}) => put("request", id, { said: r.label, order: order++, ...r }, links);

ask("gift", { label: "Accept gift cards", stage: "ready", done: "A customer can pay all or part of an order with a gift card code.", plain: "I'll add a gift card box to checkout. The code takes its value off the total, and a card pays whatever is left.", priority: "High", source: "Dana · 2 weeks ago · written in the plan", size: 4 }, { about: "pay", adds: "a-gift" });
ask("dark", { label: "Dark mode for the shop", stage: "ready", done: "Visitors can switch themes and the choice is remembered.", plain: "I'll give every page a dark version and put a switch in the menu. The shop remembers what each visitor chose.", priority: "Medium", source: "You · yesterday · typed on Home", size: 2 }, { about: "shop", adds: "a-dark" });
ask("untangle", { label: "Untangle Checkout and Payments", stage: "ready", done: "Neither group of code relies on the other in a loop.", plain: "I'll move what Checkout and Payments share into one place, so neither has to reach back into the other. Nothing on the page changes.", priority: "Medium", source: "n-dx · 2 hours ago · suggested by the analysis", size: 1 }, { about: "pay", fixes: "loop" });
ask("news", { label: "Newsletter sign-up", stage: "ready", done: "Visitors can join the list from the footer.", plain: "I'll add a short sign-up box to the bottom of every page, and keep the list where you can see it.", priority: "Low", source: "You · Monday · typed on Home", size: 2 }, { about: "shop" });
ask("sales", { label: "Weekly sales summary by email", stage: "ready", done: "The owner gets an email every Monday with last week's orders and takings.", plain: "I'll add up the week every Monday morning and email the owner the orders and takings.", priority: "Low", source: "Dana · last month · imported from Jira (SHOP-142)", size: 3, holder: "Dana" }, { about: "admin", adds: "a-sales" });
ask("fast", { label: "Faster checkout", said: "Make checkout faster for people who have ordered before", stage: "idea", done: "", question: "How should a returning customer pay?", plain: "I'll shorten checkout for customers who have ordered before, so they don't fill in the same details again.", priority: "Medium", source: "You · today · typed on Home", size: 3 }, { about: "pay" });
ask("export", { label: "Export orders as a spreadsheet", stage: "idea", done: "", priority: "Low", source: "Dana · last week · asked the Guide", size: 0 }, { about: "admin" });
ask("loyal", { label: "Loyalty points for regulars", stage: "idea", done: "", priority: "Low", source: "You · Tuesday · typed on Home", size: 0 });

ask("signup", {
  label: "Fix the sign-up error", said: "People with long email addresses can't sign up. Fix it.", stage: "building",
  done: "A long email address can sign up, and a wrong address shows a clear message.", priority: "High", source: "You · today · typed on Home", size: 3, used: 0.007, turn: 1,
}, { about: "acct", adds: "a-signup" });
PLANS["signup"]!.forEach((label, order) =>
  put("step", `signup-${order + 1}`, { label, order, log: [], ...(order === 0 ? { state: "done", seconds: 212 } : { state: order === 1 ? "working" : "next" }) }, { "step-of": "signup" }));
put("run", "signup-run", { label: "Build", took: "5m 10s so far", state: "working" }, { "run-of": "signup", "run-by": "claude" });

ask("open-signup", { label: "Let anyone sign up with an email address", stage: "ready", done: "A visitor can create an account with only an email address and a password.", plain: "I'll let anyone make an account with an email address and a password, and nothing else to fill in.", priority: "High", source: "Dana · 2 weeks ago · written in the plan", size: 3 }, { about: "acct", after: "signup" });

ask("contact", {
  label: "Contact page", said: "Add a contact page with a form that emails me", stage: "trying",
  plain: "A new Contact page with a short form for a visitor's name, email and message, linked from the menu on every page.",
  done: "Visitors can reach the Contact page from the menu, and sending the form emails you the message.", priority: "Medium", source: "You · today · typed on Home", size: 3, used: 0.021, address: "my-shop.local/contact",
}, { about: "shop", adds: "a-contact" });
[["Build the page", "A new page with name, email and message fields.", 284], ["Add the menu link", "On every page.", 196], ["Send the email", "To the address in your shop settings.", 231]].forEach(([label, note, seconds], at) =>
  put("step", `contact-${at + 1}`, { label, note, seconds, state: "done", order: at, log: [] }, { "step-of": "contact" }));
put("run", "contact-run", { label: "Build", took: "11m 51s", state: "finished" }, { "run-of": "contact", "run-by": "claude" });
put("run", "contact-second", { label: "Second opinion", took: "31s", state: "finished" }, { "run-of": "contact", "run-by": "codex" });
[["a41c9e2", "Add contact page"], ["7be03d1", "Link it in the menu"], ["c9920f4", "Email the owner"]].forEach(([ref, label]) => put("save", `s-${ref}`, { ref, label }, { "saved-by": "contact-run" }));
put("save", "s-signup-1", { ref: "5d20c7b", label: "Accept long email addresses" }, { "saved-by": "signup-run" });

const kept = (id: string, label: string, on: string, used: number, about: string, done: string, adds?: string, source = "You · typed on Home") => {
  ask(id, { label, stage: "kept", done, priority: "Medium", source, size: 2, keptOn: on, used }, { about, ...(adds ? { adds } : {}) });
  PLANS[id]!.forEach((step, order) => { put("step", `${id}-${order + 1}`, { label: step, state: "done", seconds: [243, 187, 214][order]!, order, log: [] }, { "step-of": id }); });
  const all = PLANS[id]!.reduce((n, _, i) => n + [243, 187, 214][i]!, 0);
  put("run", `${id}-run`, { label: "Build", took: `${Math.floor(all / 60)}m ${all % 60}s`, state: "finished" }, { "run-of": id, "run-by": "claude" });
  PLANS[id]!.forEach((step, order) => put("save", `s-${id}-${order + 1}`, { ref: [...`${id}${order}`].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(7, "0").slice(0, 7), label: step }, { "saved-by": `${id}-run` }));
};
kept("logo", "New logo in the header", "2026-12-09", 0.009, "shop", "Every page shows the new logo.");
kept("hours", "Opening hours on the home page", "2026-12-07", 0.008, "shop", "Visitors see today's hours without scrolling.", "a-hours");
kept("card", "Card payments", "2026-11-19", 0.031, "pay", "A customer can pay by card.", "a-card");
kept("codes", "Discount codes", "2026-11-12", 0.012, "pay", "A valid code takes the right amount off.", "a-discount");
kept("reset", "Forgotten passwords", "2026-11-03", 0.009, "acct", "A customer can set a new password from an email.", "a-reset", "Dana · asked the Guide");
kept("past", "Past orders", "2026-10-22", 0.014, "acct", "A signed-in customer sees every order they made.", "a-past");
kept("receipt", "Receipts by email", "2026-10-12", 0.008, "pay", "Every order sends a receipt within a minute.", "a-receipt", "Dana · written in the plan");

/* ---- ready to release? */
export const CHECKS: [string, boolean][] = [["Automatic tests", true], ["Checks run on every change", true], ["One-step release", true], ["A way to roll a release back", false], ["Database changes are scripted", true], ["Feature switches", false], ["Quality checks before merging", true], ["Error monitoring", true], ["Limits on what the AI can touch", true]];
CHECKS.forEach(([label, inPlace], at) => put("check", `k-${at}`, { label, inPlace, order: at }));

/* ---- this computer */
let at = 0;
const left = (id: string, tier: string, label: string, why: string, more: Record<string, unknown> = {}) => put("leftover", id, { label, why, tier, state: "there", order: at++, ...more });
left("servers", "safe", "22 leftover preview servers", "No owner. The folders they served are gone. Running for 23 hours.", { does: "Stop them", frees: "2.3 GB of memory and 22 ports", count: 22, examples: ["port 49575 · since yesterday 1:34 pm · from copy “desktop-beta”", "port 49576 · since yesterday 1:34 pm · from copy “desktop-beta”", "port 49621 · since yesterday 1:34 pm · from copy “desktop-beta”", "and 19 more"] });
left("analyzes", "safe", "6 leftover analyzes", "No owner. Each is working in a temporary folder that a finished test created.", { does: "Stop them", frees: "0.3 GB of memory", count: 6, examples: ["since yesterday 1:53 pm · from copy “turing”", "since yesterday 4:25 pm · from copy “albattani”", "and 4 more"] });
left("copies", "safe", "23 worktrees with nothing to lose", "No uncommitted changes, and every commit is already in main.", { does: "Remove the folders. Their branches stay", frees: "4.1 GB of disk", copies: 22, examples: ["prd-pr-review · nothing beyond main", "ndx-desktop-preview · 55 commits, all in main", "mock-network-plan · 14 commits, all in main", "and 20 more"], skipped: "A file in one of them changed while cleaning, so it was left alone." });
left("holds", "safe", "3 holds left by finished builds", "The builds that took them have ended, so other builds are being kept off these tasks for no reason.", { does: "Release them", frees: "3 tasks to be worked on", examples: ["claim on “Gift cards at checkout” · owner process gone", "validation slot · owner process gone", "and 1 more"] });
left("unmerged", "your call", "14 worktrees with unmerged work that is backed up", "Everything is pushed to GitHub. 9 of them have a pull request that was merged.", { does: "Remove the folders. Branches stay here and on GitHub", frees: "2.6 GB of disk", copies: 14, examples: ["stack-aware-ci · 2 commits · pushed · PR merged", "sandbox-loopback · 12 commits · pushed · PR merged", "health-insurance-history · 22 commits · pushed · PR open", "and 11 more"] });
left("old-hub", "your call", "n-dx is running an outdated copy of itself", "Its program folder was removed 3 days ago, so it is running code that is no longer on disk. No build is going through it right now.", { does: "Restart it. Open dashboards reconnect on their own", frees: "fixes and updates to take effect" });
left("double", "your call", "A second dashboard is serving my-shop", "Two servers answer for the same project. The registered one is on port 54082.", { does: "Stop the unregistered one on port 54120", frees: "0.2 GB of memory and 1 port", count: 1 });
left("only-copy", "left alone", "9 worktrees hold the only copy of some work", "They have uncommitted changes, or commits that were never pushed anywhere.");
left("in-use", "left alone", "Builds in progress and their processes", "Stop a build from its own page if you need to.");
left("sessions", "left alone", "24 assistant connections using 1.8 GB", "Owned by 6 open Claude sessions. They close when those sessions do.");

at = 0;
const proc = (id: string, label: string, note: string, state: string, memory: number, more: Record<string, unknown> = {}, links: Record<string, string> = {}) => put("running", id, { label, note, state, memory, count: 1, order: at++, ...more }, links);
proc("p-servers", "22 preview servers", "Left by a test run yesterday. The folders they served are gone.", "left behind", 2.3, { count: 22, port: "49575–49749", ports: 22, since: "23 hours", mark: "safe to stop" }, { "cleaned-with": "servers" });
proc("p-analyzes", "6 analyzes", "Left by a test run yesterday, working in temporary folders.", "left behind", 0.3, { count: 6, since: "yesterday", mark: "safe to stop" }, { "cleaned-with": "analyzes" });
proc("p-hub", "n-dx", "Outdated: its program folder was removed 3 days ago", "worth a look", 0.1, { port: "3117", ports: 1, since: "3 days", mark: "restart advised" }, { "cleaned-with": "old-hub" });
proc("p-shop", "my-shop", "Dashboard server", "fine", 0.2, { port: "54082", ports: 1, since: "3 days" }, { "started-by": "p-hub" });
proc("p-sessions", "24 assistant connections", "Owned by 6 open Claude sessions", "idle", 1.8, { count: 24, mark: "left alone" }, { "started-by": "p-shop", "cleaned-with": "sessions" });
proc("p-build", "Build runner", "Building “Fix the sign-up error”", "fine", 0.1, {}, { "started-by": "p-shop" });
proc("p-claude", "Claude", "The AI doing the work", "fine", 0.2, {}, { "started-by": "p-build" });
proc("p-tests", "Test run", "Inside the sandbox", "fine", 0.1, {}, { "started-by": "p-build" });
proc("p-preview", "Preview of your shop", "Started by “Try it” · still running", "fine", 0.1, { port: "5173", ports: 1, since: "40 min" }, { "started-by": "p-shop" });
proc("p-double", "Second dashboard server", "Also serving my-shop, but not registered", "worth a look", 0.2, { port: "54120", ports: 1, since: "2 days", mark: "your call" }, { "started-by": "p-shop", "cleaned-with": "double" });
proc("p-sample", "practice-shop", "Dashboard server", "idle", 0.2, { port: "53610", ports: 1, since: "3 days" }, { "started-by": "p-hub" });

/** Every record and tie, as a snapshot the store opens from. */
export const seed = { nodes, edges };
for (const n of nodes) if (n["kind"] === "request" && SKETCHES[n.id]) Object.assign(n, SKETCHES[n.id]);
for (const n of nodes) if (PLANS[n.id]) Object.assign(n, { plan: PLANS[n.id], size: PLANS[n.id]!.length });
/** Finished steps, each starting when the one before it was saved. */
const finished = (id: string, from: number) => { for (const n of [...nodes]) if (n.id.startsWith(`${id}-`) && n["kind"] === "step" && n["state"] === "done") { reach(seed, n.id, "saving", { from }); from += Number(n["seconds"]); } };
finished("signup", 9 * 3600 + 34 * 60 + 50); finished("contact", 8 * 3600 + 52 * 60 + 5);
finished("logo", 14 * 3600 + 10 * 60); finished("hours", 10 * 3600 + 26 * 60); finished("card", 9 * 3600 + 5 * 60); finished("codes", 16 * 3600 + 40 * 60);
finished("reset", 11 * 3600 + 15 * 60); finished("past", 13 * 3600 + 20 * 60); finished("receipt", 9 * 3600 + 48 * 60);
reach(seed, "signup-2", "building");
