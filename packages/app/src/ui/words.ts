import type { Rec, Week } from "../domain/usage.js";
import type { Req, Shop, Standing } from "./model.js";

/* The sentences more than one page says, so they are said the same way. */

const DAY = 86_400_000;
const noon = (iso: string) => Date.parse(`${iso.slice(0, 10)}T12:00:00Z`);

/** "yesterday", "on Tuesday", "3 weeks ago", counted from the server's clock and not this computer's. */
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

export const share = (n: number) => `${n > 0 && n < 0.01 ? (n * 100).toFixed(1) : Math.round(n * 100)}%`;
/** The figure is as old as the AI's own last word on it, so one that is not from today says which day it is from. */
export function planLine({ used, usedAt }: Week, now: string): string {
  const day = ago(usedAt, now);
  return `${share(used)} of this week's plan used${day === "today" ? "" : `, recorded ${day}`}`;
}
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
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
  if (r.standing === "paused") return "paused";
  if (r.standing === "queued") return "waiting";
  return r.steps.length ? `step ${r.at} of ${r.steps.length} · ${stageWord(r)}` : "starting";
};

export function countText(shop: Shop): string {
  if (!shop.inFlight.length) {
    if (shop.trying.length) return `${shop.trying.length} ready to try`;
    return shop.missing("runs") ? "Builds can't be read" : "Nothing building";
  }
  const is = (s: Standing) => shop.inFlight.filter((r) => r.standing === s).length;
  const kinds: [Standing, string][] = [["building", "building"], ["paused", "paused"], ["queued", "waiting"]];
  return kinds.filter(([s]) => is(s)).map(([s, said]) => `${is(s)} ${said}`).join(" · ");
}

export function healthLine(shop: Shop): string {
  if (shop.missing("code")) return "The code can't be read yet";
  const inState = (state: string) => shop.findings.filter((f) => f["state"] === state).length;
  const open = inState("open"), fixing = inState("fixing");
  return `${open ? `${count(open, "thing")} worth fixing` : "Nothing to fix"}${fixing ? ` · ${fixing} being fixed` : ""}`;
}

export function machineLine(shop: Shop): string {
  const { programs, memory } = shop.machine;
  if (!programs) return shop.missing("computer") ? "This computer can't be read" : "Nothing running";
  return `${count(programs, "program")}${memory === undefined ? "" : ` · ${memory.toFixed(1)} GB`}`;
}

/** When there is no AI to name. Which ones are connected is read from this computer. */
export const noAiLine = (shop: Shop) => (shop.missing("computer") ? "AI connections can't be read" : "No AI connected yet");

/* ---------------------------------------------- what needs the person */

export interface Need { id: string; tone: "ask" | "stop"; title: string; body: string; action: string; to: string }

const quoted = (rs: Req[]) => list(rs.map((r) => `“${r.label}”`));
const paused = (rs: Req[]) => (rs.length ? `${quoted(rs)} ${rs.length === 1 ? "is" : "are"} paused.` : "");

function needOfAi(shop: Shop, ai: Rec): Need {
  const held = shop.inFlight.filter((r) => r.ai?.id === ai.id && r.standing === "paused"), out = ai["state"] === "signed out";
  const until = ai["until"] ? `It can be used again at ${String(ai["until"])}.` : "";
  return {
    id: ai.id, tone: "stop", action: "See options", to: "/usage",
    title: out ? `${ai.label} was signed out` : `${ai.label} reached its usage limit`,
    body: [paused(held), out ? "" : until].filter(Boolean).join(" ") || (shop.missing("runs") ? "" : "Nothing is waiting for it."),
  };
}

/** Derived from the records every time, so nothing "needs you" after it is dealt with. */
export function needs(shop: Shop): Need[] {
  const said = shop.assistants.filter((a) => a["state"] !== "connected").map((ai) => needOfAi(shop, ai));
  // An AI that is at its limit has said so already.
  if (shop.stopped && shop.builder?.["state"] === "connected") {
    said.push({
      id: "limit", tone: "stop", action: "See options", to: "/usage", body: "New builds wait until the week starts again.",
      title: `This week's ${shop.builder.label} plan is used up`,
    });
  }
  // A request whose build failed is back in line, where nothing else would say that somebody has to look at it.
  for (const r of [...shop.inFlight, ...shop.pending].filter((x) => x.trouble)) {
    said.push({
      id: `stuck-${r.id}`, tone: "stop", action: "Look at it", to: `/building/${r.id}`,
      title: `${r.label}: ${r.trouble}`, body: r.troubleWhy ?? "",
    });
  }
  for (const r of shop.trying) {
    said.push({
      id: `try-${r.id}`, tone: "ask", to: `/result/${r.id}`, action: r.trouble ? "Look at it" : "Try it",
      title: r.trouble ? `${r.label} needs one thing first` : `${r.label} is ready to try`,
      body: r.trouble ?? "Try it, then keep it or undo it.",
    });
  }
  for (const r of shop.requests.filter((x) => x.standing === "question")) {
    said.push({
      id: `ask-${r.id}`, tone: "ask", action: "Answer", to: `/ask/${r.id}`,
      title: `${r.label} needs an answer`, body: r.question ?? "",
    });
  }
  return said;
}
