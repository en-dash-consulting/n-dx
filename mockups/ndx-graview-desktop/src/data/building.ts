import type { StageName } from "../domain/schema.js";

/*
 * WHAT HAPPENS INSIDE ONE STEP, WRITTEN OUT. The order is the real one for a
 * task under `ndx work`: look, build, three reviewers at once, one fix, a
 * check of the fix, a second opinion, every test, a saved change. The sample
 * shop and the simulated builder both read from here, so a build that is
 * watched and one that is opened half way tell the same story.
 */
export interface Found { label: string; where: string; ends: "fixed" | "later" | "not a problem"; why: string }
export interface Work { look: string[]; build: string[]; found: [Found[], Found[], Found[]]; tests: number }

const WORK: Record<string, Work> = {
  "signup-1": {
    look: ["Read the sign-up form and its rules", "Found the limit: 30 characters"],
    build: ["Raised the limit to the standard 254 characters", "Made room for a long address on a phone", "Added a test for long addresses", "Ran the tests for Accounts: all pass"],
    found: [[], [{ label: "An address over 254 characters shows a blank page", where: "Sign-up form", ends: "fixed", why: "It now says the address is too long." }], []], tests: 15,
  },
  "signup-2": {
    look: ["Read the sign-up form's messages", "Found one message used for every mistake"],
    build: ["Wrote a message for a missing @ sign", "Wrote one for a missing ending, like .com", "Moved the message under the field, where people look", "Added a test for each message", "Ran the tests for Accounts: all pass"],
    found: [
      [{ label: "The message stays after the address is corrected", where: "Sign-up form", ends: "fixed", why: "It goes away as soon as the address is right." }],
      [{ label: "Screen readers never hear the message", where: "Sign-up form", ends: "fixed", why: "It is read out when it appears." }, { label: "An address with a plus sign might be refused", where: "Email rules", ends: "not a problem", why: "A test already shows it is accepted." }],
      [],
    ], tests: 15,
  },
  "signup-3": {
    look: ["Read the email field in account settings", "Compared it with the sign-up form"],
    build: ["Moved the rules to one place", "Used them in account settings", "Added a test for changing an address", "Ran the tests for Accounts: all pass"],
    found: [[], [], []], tests: 16,
  },
};
/** A step the sample finished long ago: only what the reviews came to is worth its own words. */
const past = (tests: number, ...found: Found[]): Work => ({
  look: ["Read the pages this touches", "Checked the rules this part always keeps"],
  build: ["Wrote the change on its own copy", "Fitted it to the shop's look", "Added a test for it", "Ran the tests for this part: all pass"],
  found: [found, [], []], tests,
});
Object.assign(WORK, {
  "contact-1": {
    look: ["Read how the shop's other pages are made", "Found the form the sign-up page uses"],
    build: ["Wrote the page with name, email and message", "Gave it the shop's look", "Added a test for the form", "Ran the tests for the shop's pages: all pass"],
    found: [[{ label: "Pressing Send twice sends two messages", where: "Contact form", ends: "fixed", why: "The second press is ignored now." }], [], [{ label: "A very long message runs off the page", where: "Contact page", ends: "fixed", why: "It wraps onto the next line now." }]], tests: 13,
  },
  "contact-2": past(13),
  "contact-3": past(14, { label: "Sending could take a while on a slow connection", where: "Contact form", ends: "not a problem", why: "The page already says it is sending." }),
  "logo-1": past(11),
  "hours-1": past(11, { label: "Holidays show the normal hours", where: "Home page", ends: "fixed", why: "A holiday says it is closed." }),
  "hours-2": past(12),
  "card-1": past(8, { label: "The card number stays on screen after paying", where: "Checkout", ends: "fixed", why: "It is cleared as soon as the payment is sent." }),
  "card-2": past(9, { label: "A refused card gives no reason", where: "Checkout", ends: "fixed", why: "It says what to try next." }),
  "card-3": past(10),
  "codes-1": past(10, { label: "A code works after its last day", where: "Checkout", ends: "fixed", why: "It is refused, with the date it ended." }),
  "codes-2": past(11),
  "reset-1": past(8, { label: "The email works more than once", where: "Password reset", ends: "fixed", why: "It stops working after the first use." }),
  "reset-2": past(8),
  "past-1": past(6),
  "past-2": past(7, { label: "A refunded order looks paid", where: "Past orders", ends: "fixed", why: "It says refunded, with the date." }),
  "receipt-1": past(5, { label: "A receipt goes out before the payment clears", where: "Checkout", ends: "fixed", why: "It waits for the payment now." }),
} satisfies Record<string, Work>);
/** Any other step: the first has something to fix, the second is clean, the third has a false alarm. */
const ANY: Work[] = [
  {
    look: ["Read the pages this touches", "Checked the rules this part always keeps"],
    build: ["Wrote the first piece on its own copy", "Matched the look of the other pages", "Added a test for it", "Ran the tests for this part: all pass"],
    found: [[{ label: "It was not tested on a phone-sized page", where: "The new test", ends: "fixed", why: "The test runs at both sizes now." }], [], [{ label: "The same words are written in two places", where: "This change", ends: "fixed", why: "They come from one place now." }]], tests: 14,
  },
  {
    look: ["Read what the last step wrote", "Listed what has to change"],
    build: ["Wrote the change", "Checked it on a phone-sized page", "Added a test for it", "Ran the tests for this part: all pass"],
    found: [[], [], []], tests: 14,
  },
  {
    look: ["Read what the last step wrote", "Listed what is left"],
    build: ["Wrote the last piece", "Tidied up", "Added a test for it", "Ran the tests for this part: all pass"],
    found: [[], [{ label: "The page could load slowly on a phone", where: "Home page", ends: "not a problem", why: "Nothing large was added." }], []], tests: 14,
  },
];
/** The sample's own steps are `signup-2`; the ones a build writes are `signup-s2`. */
export const workFor = (step: string, order: number): Work => WORK[step.replace(/-s(\d+)$/, "-$1")] ?? ANY[order % ANY.length]!;
export const FIX_TESTED = "Ran the tests again: all pass";
/** Said when what was raised turned out not to need a change. */
export const NOTHING_CHANGED = "Changed nothing, so the tests did not need to run again";
export const UNDONE = "The message still stayed on screen after a second try.";
export const SAVED = "Saved as its own change";
export const testLines = (w: Work) => [0.4, 0.75, 1].map((k) => `${Math.round(w.tests * k)} of ${w.tests} tests pass`);

/** The steps a request is built in, where somebody has planned them. */
export const PLANS: Record<string, string[]> = {
  signup: ["Accept long email addresses", "Say what is wrong with an address", "Use the same rules in account settings"],
  contact: ["Build the page", "Add the menu link", "Send the email"],
  logo: ["Swap the logo on every page"],
  hours: ["Show today's hours", "Let the owner change them"],
  card: ["Take a card number safely", "Charge the card", "Show the payment on the order"],
  codes: ["Check a code", "Take the right amount off"],
  reset: ["Send the email", "Set the new password"],
  past: ["List the orders", "Open one to see what was in it"],
  receipt: ["Send a receipt for every order"],
  gift: ["Take a gift card code", "Take it off the total", "Let a card pay the rest", "Show what is left on the gift card"],
  dark: ["A dark version of every color", "The switch in the menu"],
  untangle: ["Give both one place for prices"],
  news: ["The sign-up box in the footer", "Keep the list, and a way off it"],
  sales: ["Add up the week", "Write the email", "Send it every Monday"],
  fast: ["Remember how they paid", "Skip the details they gave before", "Keep new customers' checkout as it is"],
  "open-signup": ["Sign up with only an email and a password", "Confirm the address by email", "Turn it on for everyone"],
};

/* ------------------------------------------------- a step, part way */

type Seed = { nodes: ({ id: string } & Record<string, unknown>)[]; edges: { kind: string; from: string; to: string }[] };
const clock = (n: number) => [n / 3600, (n / 60) % 60, n % 60].map((x) => String(Math.floor(x)).padStart(2, "0")).join(":");
/** Writes what a step's records hold once it has got as far as `to`. */
export function reach(s: Seed, id: string, to: StageName, { by = "claude", other = "codex", from = 9 * 3600 + 38 * 60 + 30, all = false, failed = false, undone = false }: { by?: string; /** Who gives the second opinion. Nobody, when only one AI is connected. */ other?: string; from?: number; all?: boolean; failed?: boolean; undone?: boolean } = {}) {
  const step = s.nodes.find((n) => n.id === id)!, whole = workFor(id, Number(step["order"])), w = failed ? { ...whole, found: [whole.found[0], whole.found[1], []] as Work["found"] } : whole, log: string[] = [];
  const order: StageName[] = ["looking", "building", "reviewing", "fixing", "checking", "second opinion", "testing", "saving"], at = order.indexOf(to), past = (x: StageName) => order.indexOf(x) < at, here = (x: StageName) => to === x;
  let t = from; const say = (stage: StageName, lines: string[]) => { for (const l of lines) { log.push(`${clock(t)} ${stage}: ${l}`); t += 11; } };
  const review = (n: number, label: string, reads: string, who: string, done: boolean, seconds?: number) => {
    s.nodes.push({ id: `${id}-v${n + 1}`, kind: "review", label, reads, state: done ? "finished" : "reading", order: n, ...(done && seconds ? { seconds } : {}) });
    s.edges.push({ kind: "review-of", from: `${id}-v${n + 1}`, to: id }, { kind: "review-by", from: `${id}-v${n + 1}`, to: who });
  };
  // A clean read skips the fix and its check.
  const found = w.found.some((f) => f.length), fixed = w.found.flat().some((f) => f.ends === "fixed");
  say("looking", here("looking") ? w.look.slice(0, -1) : w.look);
  if (past("looking")) say("building", here("building") ? w.build.slice(0, -2) : w.build);
  if (past("building")) w.found.forEach((f, n) => {
    const done = past("reviewing") || all || n === 1; t += 23; review(n, `Reviewer ${n + 1}`, "the change", by, done, [62, 69, 63][n]!);
    if (failed && n === 2) Object.assign(s.nodes.at(-1)!, { state: "failed", seconds: undefined });
    if (past("reviewing") || all) f.forEach((p, k) => {
      s.nodes.push({ id: `${id}-v${n + 1}-p${k + 1}`, kind: "problem", label: p.label, where: p.where, order: k, ...(undone && p.ends === "fixed" ? { state: "later", why: "The fix was undone." } : past("fixing") ? { state: p.ends, why: p.why } : { state: here("fixing") ? "fixing" : "open" }) });
      s.edges.push({ kind: "raised-by", from: `${id}-v${n + 1}-p${k + 1}`, to: `${id}-v${n + 1}` });
    });
  });
  if (past("fixing") && found) say("fixing", [fixed ? FIX_TESTED : NOTHING_CHANGED]);
  if ((past("fixing")) && fixed) review(3, "Check of the fix", "the fix", by, past("checking") || undone);
  if (past("checking") && other) review(fixed ? 4 : 3, "Second opinion", "everything", other, past("second opinion"), 31);
  if (past("second opinion")) say("testing", here("testing") ? testLines(w).slice(0, -1) : testLines(w));
  if (here("saving")) say("saving", [SAVED]);
  Object.assign(step, { stage: to, log, ...(undone ? { undone: UNDONE } : {}) });
}
