import type { Rec } from "../domain/usage.js";
import { isWrong, pathOf, type Req, type Shop } from "./model.js";
import { list, sentence } from "./words.js";

/*
 * WHAT WAITS FOR THE PERSON. Derived from the records every time, so nothing
 * "needs you" after it is dealt with. `body` is whole sentences; `title` has
 * no mark at its end.
 */
export interface Need { id: string; tone: "ask" | "stop"; title: string; body: string; action: string; to: string }

/** The builds that can't go on until this AI works again. */
const heldBy = (shop: Shop, ai: Rec) => shop.inFlight.filter((r) => r.ai?.id === ai.id && r.standing !== "building");

function needOfAi(shop: Shop, ai: Rec, held: Req[]): Need {
  const out = ai["state"] === "signed out", names = list(held.map((r) => `“${r.label}”`));
  const how = held.every((r) => r.standing === "paused") ? "paused" : "waiting for it";
  const until = !out && ai["until"] ? `It can be used again at ${String(ai["until"])}.` : "";
  const nothing = shop.missing("runs") ? "" : "Nothing is waiting for it.";
  return {
    id: ai.id, tone: "stop", action: "See options", to: "/usage",
    title: out ? `${ai.label} was signed out` : `${ai.label} reached its usage limit`,
    body: [held.length ? `${names} ${held.length === 1 ? "is" : "are"} ${how}.` : "", until].filter(Boolean).join(" ") || nothing,
  };
}

const toTry = (r: Req): Need => ({
  id: `try-${r.id}`, tone: "ask", to: pathOf(r), action: r.trouble ? "Look at it" : "Try it",
  title: r.trouble ? `${r.label} needs one thing first` : `${r.label} is ready to try`,
  body: sentence(r.trouble ?? "Try it, then keep it or undo it."),
});
const toAnswer = (r: Req): Need => ({
  id: `ask-${r.id}`, tone: "ask", action: "Answer", to: pathOf(r), title: `${r.label} needs an answer`, body: sentence(r.question ?? ""),
});
/** Why it went wrong is said on the build's own page. */
const stuck = (r: Req): Need => ({
  id: `stuck-${r.id}`, tone: "stop", action: "Look at it", to: pathOf(r), title: r.label, body: sentence(r.trouble ?? ""),
});

/** What the person can settle now comes first. An AI that can't work comes before it only while a build waits for it. */
export function needs(shop: Shop): Need[] {
  const ais = shop.assistants.filter((a) => a["state"] !== "connected").map((ai) => ({ ai, held: heldBy(shop, ai) }));
  // An AI at a limit that nothing waits for needs nobody: the status bar says it.
  const last = ais.filter(({ ai, held }) => !held.length && ai["state"] === "signed out").map(({ ai }) => needOfAi(shop, ai, []));
  const waiting = shop.inFlight.length > 0 || shop.pending.some((r) => r.rank);
  if (shop.stopped && waiting && shop.builder?.["state"] === "connected") {
    last.unshift({
      id: "limit", tone: "stop", action: "See options", to: "/usage", body: "New builds wait until the week starts again.",
      title: `This week's ${shop.builder.label} plan is used up`,
    });
  }
  return [
    ...ais.filter(({ held }) => held.length).map(({ ai, held }) => needOfAi(shop, ai, held)),
    ...shop.trying.map(toTry),
    ...shop.pending.filter((r) => r.standing === "question").map(toAnswer),
    // A request whose build failed is back in line, where nothing else would say that somebody has to look at it.
    ...[...shop.inFlight, ...shop.pending].filter((r) => isWrong(r) && r.standing !== "question").map(stuck),
    ...last,
  ];
}
