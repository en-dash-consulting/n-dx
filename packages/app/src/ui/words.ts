import { dayHere } from "../domain/day.js";
import type { Week } from "../domain/usage.js";
import { isBarred, isLeft, isWrong, type Req, type Shop, type Standing } from "./model.js";

/* The sentences more than one page says, so they are said the same way. */

/** Said beside a field with words in it, in a project without a plan these pages can show. */
export const NOT_HERE = "Asking isn't possible in this project. What you typed is kept.";
/** Under the name of a page whose record isn't there. Without a plan to show, the page has `NoPlan` (unread.tsx) instead. */
export const goneLine = ({ planless, missing }: Shop, gone: string) =>
  (planless ? undefined : missing("plan") ? "The plan can't be read right now." : gone);

const DAY = 86_400_000;
/** Noon in Greenwich of the day it was here, so that every day is as long as the next, also when the clocks change. */
const noon = (iso: string) => Date.parse(`${dayHere(iso)}T12:00:00Z`);

/** "yesterday", "on Tuesday", "3 weeks ago", in the person's own days and from the server's clock. */
export function ago(iso: string, now: string): string {
  const days = Math.round((noon(now) - noon(iso)) / DAY), then = new Date(noon(iso));
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `on ${then.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}`;
  if (days < 14) return "last week";
  const today = new Date(noon(now));
  const months = (today.getUTCFullYear() - then.getUTCFullYear()) * 12 + today.getUTCMonth() - then.getUTCMonth();
  if (days < 28 || months === 0) return `${Math.round(days / 7)} weeks ago`;
  if (months === 1) return "last month";
  return `in ${then.toLocaleDateString("en-US", { month: "long", ...(months < 12 ? {} : { year: "numeric" }), timeZone: "UTC" })}`;
}

/** "today at 9:21 AM" */
export const momentOf = (iso: string, now: string) =>
  `${ago(iso, now)} at ${new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
/** "9 minutes so far", for a build that is going on. */
export function soFar(seconds: number): string {
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (minutes < 1) return "less than a minute so far";
  return `${[hours ? count(hours, "hour") : "", rest ? count(rest, "minute") : ""].filter(Boolean).join(" ")} so far`;
}
/** "40 seconds", "about 12 minutes", "about 2 hours" */
export function lasted(seconds: number): string {
  const minutes = Math.round(seconds / 60), hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (seconds < 90) return count(Math.round(seconds), "second");
  return `about ${[hours ? count(hours, "hour") : "", rest ? count(rest, "minute") : ""].filter(Boolean).join(" ")}`;
}

/** A day as it is written, with the year when that is not this one. */
const written = (iso: string, now: string, how: Intl.DateTimeFormatOptions) => new Date(noon(iso)).toLocaleDateString(
  "en-US", { ...how, timeZone: "UTC", ...(dayHere(iso).slice(0, 4) === dayHere(now).slice(0, 4) ? {} : { year: "numeric" }) },
);
/** "tomorrow at 9:21 AM", "on Wednesday, January 6 at 9:21 AM", for a moment that is still to come. */
export function comesAt(iso: string, now: string): string {
  const days = Math.round((noon(iso) - noon(now)) / DAY);
  // A day this close needs no year, though it may be in the next one.
  const when = days <= 0 ? "today" : days === 1 ? "tomorrow" : `on ${weekdayOf(iso, days < 14 ? iso : now)}`;
  return `${when} at ${new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}
/** When an AI at its limit can work again. Empty when nobody said. */
export const againAt = (until: unknown) => (until ? `It can be used again at ${String(until)}.` : "");
/** "February 11" */
export const dayOf = (iso: string, now: string) => written(iso, now, { month: "long", day: "numeric" });
/** "Wednesday, February 11" */
export const weekdayOf = (iso: string, now: string) => written(iso, now, { weekday: "long", month: "long", day: "numeric" });

/** Monday of the week a day is in. */
const weekStart = (iso: string) => noon(iso) - ((new Date(noon(iso)).getUTCDay() + 6) % 7) * DAY;
/** The stretch of time a day is listed under: "This week", "Last week", "November", "November 2025". */
export function periodOf(iso: string, now: string): string {
  const weeks = Math.round((weekStart(now) - weekStart(iso)) / (7 * DAY));
  if (weeks <= 0) return "This week";
  return weeks === 1 ? "Last week" : written(iso, now, { month: "long" });
}

export const share = (n: number) => `${n > 0 && n < 0.01 ? (n * 100).toFixed(1) : Math.round(n * 100)}%`;
/** The figure is as old as the AI's own last word on it, so one that is not from today says which day it is from. */
export function planLine({ used, usedAt }: Week, now: string): string {
  const day = ago(usedAt, now);
  return `${share(used)} of this week's plan used${day === "today" ? "" : `, recorded ${day}`}`;
}
/** A number as it is written: "1,895". */
export const figure = (n: number) => n.toLocaleString("en-US");
export const count = (n: number, one: string, many = `${one}s`) => `${figure(n)} ${n === 1 ? one : many}`;
/** Words from the records as a sentence: a period at the end only when there is no mark there yet. */
export function sentence(words: string): string {
  const said = words.trim();
  return !said || /[.!?…]["”’)]*$/.test(said) ? said : `${said}.`;
}
/** The sentences of a text. A period inside a word or a number, as in "1.1.0", ends none, nor does the one of "e.g.", "i.e." or "vs." */
export const sentencesOf = (words: string) =>
  words.trim().split(/(?<=[.!?]["”’)]*)(?<!\b(?:e\.g|i\.e|vs)\.)\s+(?=["“‘(]?[A-Z0-9])/).filter(Boolean);
/**
 * As much of a line as fits in `most` characters: whole sentences when the first one fits, or else words, never a part
 * of one. The whole of it is where the line leads.
 */
export function brief(words: string, most = 160): string {
  const said = words.trim();
  if (said.length <= most) return said;
  let whole = "";
  for (const one of sentencesOf(said)) {
    if (whole.length + one.length + 1 > most) break;
    whole = whole ? `${whole} ${one}` : one;
  }
  if (whole) return whole;
  const cut = said.slice(0, most + 1).search(/\s+\S*$/);
  return cut > 0 ? `${said.slice(0, cut).replace(/[\s,;:.]+$/, "")}…` : said;
}
/** What a kept request changed for a person, in one line, or else when it was finished. Its name is often for whoever built it. */
export const inShort = ({ plain, done }: Pick<Req, "plain" | "done">) => brief((plain && sentencesOf(plain)[0]) || done[0] || "");
export const list = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** A stage as the pages say it. "The fix was undone" is the record's own, never guessed. */
export function stageWord(r: Req): string {
  const step = r.steps.find((s) => s.state === "working");
  if (!step?.stage) return "starting";
  if (step.undone && step.stage === "checking") return "fix undone";
  return { "checking": "checking the fix", "second opinion": "getting a second opinion" }[step.stage as string] ?? step.stage;
}

/** Where a build is: "step 2 of 4 · testing". */
export const whereOf = (r: Req) => {
  if (r.elsewhere) return "on another computer";
  if (r.trouble) return "no word from it";
  if (r.standing === "paused") return "paused";
  if (r.standing === "queued") return "waiting";
  return r.steps.length ? `step ${r.at} of ${r.steps.length} · ${stageWord(r)}` : "starting";
};

/** The color of that. A build on another computer is neither going well nor badly as far as anybody can tell. */
export const toneOf = (r: Req) => (isWrong(r) ? "stop" : r.elsewhere ? "" : STANDING[r.standing].tone);

export function countText(shop: Shop): string {
  if (!shop.inFlight.length) {
    if (shop.trying.length) return `${shop.trying.length} ready to try`;
    return shop.missing("runs") ? "Builds can't be read" : "Nothing building";
  }
  const heard = shop.inFlight.filter((r) => !r.trouble), is = (s: Standing) => heard.filter((r) => r.standing === s).length;
  const kinds: [number, string][] = [
    [is("building"), "building"], [is("paused"), "paused"], [is("queued"), "waiting"],
    [shop.inFlight.filter(isWrong).length, "with no word"], [shop.inFlight.filter((r) => r.elsewhere).length, "on another computer"],
  ];
  return kinds.filter(([n]) => n).map(([n, said]) => `${n} ${said}`).join(" · ");
}

export function healthLine(shop: Shop): string {
  if (shop.codeUnread) return "The code can't be read yet";
  const inState = (state: string) => shop.findings.filter((f) => f["state"] === state).length;
  const open = inState("open"), fixing = inState("fixing");
  // The ones that were left out of the answer are worth fixing too.
  const none = shop.more("finding") ? "Nothing listed to fix" : "Nothing to fix";
  return `${open ? `${count(open, "thing")} worth fixing` : none}${fixing ? ` · ${fixing} being fixed` : ""}`;
}

/** Memory, never as zero while something uses it. */
export const gigabytes = (n: number) => (n < 0.1 ? "under 0.1 GB" : `${n.toFixed(1)} GB`);
export function machineLine(shop: Shop): string {
  const { programs, memory } = shop.machine;
  if (!programs) return shop.missing("computer") ? "This computer can't be read" : "Nothing running";
  return `${count(programs, "program")}${memory === undefined ? "" : ` · ${gigabytes(memory)}`}`;
}

/** When there is no AI to name. Which ones are connected is read from this computer. */
export const noAiLine = (shop: Shop) => (shop.missing("computer") ? "AI connections can't be read" : "No AI connected yet");

/** Where a kept change is. Never who can see it. Nothing when that could not be told. */
export const whereItIs = ({ where }: Req) =>
  ({ here: "It is only on this computer.", pushed: "It is on your project's shared copy.", unknown: "" }[where ?? "unknown"]);

const NOT_IN_LINE: Record<NonNullable<Req["held"]>, string> = {
  failed: "It won't start on its own again.",
  "put off": "It was put off, so it won't start on its own.",
  blocked: "It is marked as blocked, so it won't start on its own.",
  waits: "It waits for something that isn't finished yet.",
  "nothing to wait for": "What it waited for won't be built anymore, so it won't start on its own.",
  "no part": "It isn't in a part of the project yet, so it can't be built yet.",
  "no steps": "Every step of it was called off, so there is nothing to build.",
};
/** Why a request that was agreed on has no number in line. Empty when it has one, or when its page says all there is to say already. */
export function whyNotInLine({ standing, held, stuck }: Pick<Req, "standing" | "held" | "stuck">): string {
  // One that waits for another starts after it, unless it failed too often or something else holds it too.
  const waitsAlone = standing === "waiting" && !stuck && (!held || held === "waits"), loose = standing === "sort" && held === "no part";
  if (waitsAlone || !(standing === "parked" || standing === "waiting" || loose)) return "";
  if (!stuck) return held ? NOT_IN_LINE[held] : "It has no place in line.";
  // What keeps a person from building it is said too.
  if (held && (isBarred({ held }) || (held === "waits" && standing === "parked"))) return `${NOT_IN_LINE.failed} ${NOT_IN_LINE[held]}`;
  return NOT_IN_LINE.failed;
}

/** What a request's chip says. A build says where it is instead (`whereOf`). */
export const STANDING: Record<Standing, { said: string; tone: "" | "go" | "ask" | "stop" }> = {
  sort: { said: "not sorted yet", tone: "ask" },
  question: { said: "needs an answer", tone: "ask" },
  shape: { said: "needs a finish line", tone: "ask" },
  ready: { said: "ready to build", tone: "" },
  parked: { said: "not in line", tone: "" },
  held: { said: "taken", tone: "" },
  waiting: { said: "waits for another", tone: "" },
  building: { said: "being built", tone: "go" },
  paused: { said: "paused", tone: "stop" },
  queued: { said: "waiting its turn", tone: "" },
  trying: { said: "ready to try", tone: "ask" },
  kept: { said: "kept", tone: "go" },
  out: { said: "set aside", tone: "" },
};
/** The same for one request. One whose work is still in the folder is stopped, and not set aside. */
export const standingOf = (r: Req) => (isLeft(r) ? { said: "stopped", tone: "" as const } : STANDING[r.standing]);
