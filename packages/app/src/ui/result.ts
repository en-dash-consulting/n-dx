import type { AgreedLine } from "../contract.js";
import { problemsOf } from "./build.js";
import type { Tone } from "./kit.js";
import type { Problem, Req, Shop } from "./model.js";
import { ago, count, sentence } from "./words.js";

/* WHAT THE PAGE OF A RESULT SAYS, from its records and nothing else. No markup. */

/** What the page shows. "other" is a request that has no result: it is still to be built, or being built again. */
export type View = "trying" | "kept" | "out" | "other";
export const viewOf = ({ standing }: Req): View =>
  (standing === "trying" || standing === "kept" || standing === "out" ? standing : "other");

/** What was agreed. Before anybody could say who checks a line, every one is the person's. */
export const agreedIn = ({ lines, done }: Req): AgreedLine[] => lines ?? done.map((said) => ({ said, by: "you" }));

/** How the agreed lines stand, in a few words. Only passing tests make "all checks passed": a tick is not a check n-dx did. */
export function checksOf(r: Req): { said: string; tone: Tone } | undefined {
  const lines = agreedIn(r), open = lines.filter((l) => l.by !== "test" && !l.seen), notYet = open.filter((l) => l.by === "not yet").length;
  if (!lines.length) return undefined;
  if (lines.every((l) => l.by === "test")) return { said: "all checks passed", tone: "go" };
  if (notYet) return { said: `${count(notYet, "line isn't", "lines aren't")} so yet`, tone: "ask" };
  return open.length ? { said: `${open.length} for you to check`, tone: "ask" } : { said: "you checked the rest", tone: "" };
}

/** What the reviews raised that was neither fixed nor found not worth it. */
export const leftIn = (r: Req): Problem[] =>
  r.steps.flatMap(problemsOf).filter(({ state }) => state === "later" || state === "open" || state === "fixing");

/** What a tweak asks for when the person presses a button and types nothing. It becomes the name of a step. */
export const fixTrouble = (r: Req) => `Fix what went wrong: ${sentence(r.trouble ?? "")}`;
export const fixLeft = (left: Problem[]) => `Fix what the reviews left: ${left.map((p) => sentence(p.label)).join(" ")}`;

/** What the build says it changed: what it saved, or else the steps it finished. */
export function changedIn(r: Req): { said: string; note?: string }[] {
  const saves = r.runs.flatMap((run) => run.saves).map(({ label }) => ({ said: label }));
  if (saves.length) return saves;
  return r.steps.filter((s) => s.state === "done").map(({ label, note }) => ({ said: label, ...(note ? { note } : {}) }));
}

/** Nothing else was ever kept, which only holds when none was left out of the answer or taken out again. */
const isOnlyOne = (shop: Shop, r: Req) => {
  const first = shop.project?.["firstKept"];
  return shop.kept.length === 1 && !shop.more("request") && !shop.out.some((x) => x.outWas === "kept") && (!first || first === r.keptOn);
};

/** What it was before it was set aside, and that it can come back. */
export function wasOut({ outWas, elsewhere }: Req): string {
  if (outWas === "building") {
    return `The build was stopped, and what it did is set aside.${elsewhere ? "" : " It can carry on from there."}`;
  }
  if (outWas === "kept") return "You kept it, and it was taken out again. It is set aside, not thrown away.";
  return outWas === "trying" ? "It was built, and it was undone. The result is set aside, not thrown away." : "It is set aside, as it was.";
}

/** `just`: it was kept on this page a moment ago. */
export function headOf(shop: Shop, r: Req, just: boolean): { title: string; sub: string } {
  const { label, plain = "" } = r, name = shop.project?.label ?? "your project";
  switch (viewOf(r)) {
    case "trying": return { title: r.trouble ? `${label} needs one thing first` : `${label} is ready to try`, sub: plain };
    case "kept":
      if (!just) return { title: label, sub: r.keptOn ? `It was kept ${ago(r.keptOn, shop.now)}.` : "It was kept." };
      if (isOnlyOne(shop, r)) return { title: "Your first change is kept", sub: `“${label}” is part of ${name} from now on.` };
      return { title: `${label} is kept`, sub: `It is part of ${name} from now on.` };
    case "out": return { title: `${label} is ${r.outWas === "building" ? "stopped" : "set aside"}`, sub: wasOut(r) };
    default:
      return shop.inFlight.includes(r)
        ? { title: `${label} is being built`, sub: "There is a result to look at once the build is finished." }
        : { title: `${label} isn't built`, sub: "There is no result to look at right now." };
  }
}

/** The address of the project's own app when it is on this computer, and undefined for any other. */
export function localAddress(url: string | undefined): string | undefined {
  if (!url || !URL.canParse(url)) return undefined;
  const { protocol, hostname, origin, href } = new URL(url);
  const local = hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "[::1]";
  // What these pages are served from is not the project's app, and in a frame it could reach into this page.
  return (protocol === "http:" || protocol === "https:") && local && origin !== window.location.origin ? href : undefined;
}
