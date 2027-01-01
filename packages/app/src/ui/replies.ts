import type { AppGap } from "../contract.js";
import { stoppedLine, troubleOf } from "./build.js";
import { isLeft, isWrong, pathOf, type Part, type Req, type Shop } from "./model.js";
import { needs } from "./needs.js";
import {
  ago, count, countText, healthLine, list, machineLine, noAiLine, planLine, sentence, whereItIs, whereOf, whyNotInLine,
} from "./words.js";

/*
 * WHAT THE GUIDE SAYS. Every answer comes from the records or from the list of
 * words below, and ends at the page where something can be done about it. No
 * model is asked. What could not be read is said to be unread, and a question
 * it does not understand gets "I don't know", never a guess.
 */
export interface Way { label: string; to: string }
export interface Reply { text: string; ways?: Way[] }

/** Words these pages use that a newcomer has not met. A question has to be about the word itself and nothing more. */
const WORDS: [RegExp, string, Way?][] = [
  [/^requests?$/, "A request is something you asked for, from an idea to a change you kept."],
  [/^steps?$/, "A step is one piece of a request. Each one is built and saved on its own."],
  [/^finish lines?$/, "A finish line says how anybody will know that a request is done."],
  [/^pending work$/, "Pending work is everything that was asked for and isn't built yet.", { label: "See pending work", to: "/pending" }],
  [/^parts?(?: of (?:the|my) (?:product|project))?$/,
    "A part is one area of the project, named the way somebody using it would name it.", { label: "See the parts", to: "/about" }],
  [/^(?:quick )?reviews?$|^reviewers?$/,
    "In a review, fresh reviewers who had no part in building a step read its change and say what they think is wrong."],
  [/^second opinions?$/, "A second opinion is one more look at a finished step, by an AI that had no part in building it."],
  [/^findings?$/, "A finding is something the analysis of the code found worth fixing.", { label: "Open Project health", to: "/health" }],
  [/^(?:git )?work ?trees?$|^(?:separate )?cop(?:y|ies)(?: of (?:the|my) project)?$/,
    "A separate copy of your project is a second folder that holds it, so work in one doesn't get in the way of work in the other."],
  [/^left ?overs?$/,
    "A leftover is something a build left on this computer that nothing uses now.", { label: "See this computer", to: "/computer" }],
  [/^ports?$/, "A port is a numbered door on this computer. A program that shows a page takes one while it runs."],
];

/** The words a question asks the meaning of: "what is a step?", "what does pending work mean?". */
function wordIn(asked: string): string | undefined {
  const about = /^(?:what's|what is|what are|what does|what do|explain|define) (.+)$/.exec(asked)?.[1];
  return about?.replace(/ mean$/, "").replace(/^(?:an?|the) /, "");
}

/** Why something can't be said, when it could not be read. */
const unread = (shop: Shop, ...about: AppGap["about"][]): Reply | undefined => {
  const said = about.flatMap((x) => shop.gaps.find((gap) => gap.about === x)?.said ?? [])[0];
  return said ? { text: `I can't tell. ${sentence(said)}` } : undefined;
};
const quoted = (r: { label: string }) => `“${r.label}”`;
/** The words somebody typed, or a name, as one plain line to compare. */
const plain = (words: string) => words.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/ +/g, " ").trim();
/** The thing whose name is in the question, the longest name first. */
function namedIn<T extends { label: string }>(asked: string, all: T[]): T | undefined {
  const has = ({ label }: T) => plain(label) !== "" && ` ${asked} `.includes(` ${plain(label)} `);
  return all.filter(has).sort((a, b) => b.label.length - a.label.length)[0];
}

/** One request, as somebody would explain where it has got to. */
function aboutRequest(r: Req, shop: Shop): Reply {
  const name = quoted(r), ways = [{ label: "Open it", to: pathOf(r) }];
  const say = (...said: string[]): Reply => ({ text: said.filter(Boolean).join(" "), ways });
  switch (r.standing) {
    case "question": return say(`${name} can't start until one thing is settled.`, sentence(r.question ?? ""));
    case "sort": case "shape":
      if (r.trouble) return say(`The last build of ${name} failed.`, sentence(r.trouble), whyNotInLine(r));
      return say(
        `${name} is an idea${r.standing === "sort" ? " that hasn't been sorted yet" : ""}.`,
        r.done.length ? whyNotInLine(r) : "Nobody has said yet how to tell when it's finished.",
      );
    case "ready": case "parked":
      if (r.trouble) return say(`The last build of ${name} failed.`, sentence(r.trouble), whyNotInLine(r));
      if (r.standing === "parked") return say(`${name} isn't in line to be built.`, whyNotInLine(r));
      return say(`${name} is ready to build${r.size ? `, in ${count(r.size, "step")}` : ""}.`);
    case "waiting": return say(`${name} waits for ${quoted(r.after!)}, which has to be kept first.`, whyNotInLine(r));
    case "held": return say(`${r.holder} has ${name}.`);
    case "building": case "queued": case "paused":
      if (r.elsewhere) return say(`The build of ${name} was started on another computer.`, sentence(r.troubleWhy ?? ""));
      if (r.trouble) return say(`There is no word from the build of ${name}.`, sentence(r.trouble), sentence(r.troubleWhy ?? ""));
      return say(`${name} is being built: ${whereOf(r)}.`, sentence(r.now));
    case "trying": return say(`${name} is built and waiting for you to try it.`, troubleOf(r));
    case "kept": {
      const when = r.keptOn ? ` ${ago(r.keptOn, shop.now)}` : "";
      return say(`${name} was kept${when}.`, whereItIs(r), sentence(r.troubleWhy ?? ""));
    }
    case "out": return say(isLeft(r) ? `${name}: ${stoppedLine(r)}` : `${name} is set aside, as it was.`);
  }
}

const aboutPart = (part: Part): Reply => ({
  text: [
    `${part.label}${part.one ? `: ${sentence(part.one)}` : " is a part of the project."}`,
    part.works ? `It does ${count(part.works, "thing")} today.` : "",
  ].filter(Boolean).join(" "),
  ways: [{ label: `Open ${part.label}`, to: `/about/${part.id}` }],
});

function theProject(shop: Shop): Reply {
  const { project, parts } = shop, summary = project?.["summary"], ways = [{ label: "About this project", to: "/about" }];
  const has = parts.length ? `It has ${count(parts.length, "part")}: ${list(parts.map((p) => p.label))}.` : "";
  if (!summary && !has) return unread(shop, "plan") ?? { text: "What this project is hasn't been written down yet.", ways };
  return { text: [summary ? sentence(String(summary)) : "", has].filter(Boolean).join("\n\n"), ways };
}

function whatNeedsMe(shop: Shop): Reply {
  const waiting = needs(shop), gap = unread(shop, "plan", "runs");
  // An AI that was signed out needs the person too, and which ones are is read from this computer.
  const ais = shop.missing("computer") && !shop.assistants.length ? sentence(noAiLine(shop)) : "";
  if (!waiting.length) return gap ?? { text: ais ? `Nothing that could be read needs you. ${ais}` : "Nothing needs you right now." };
  const said = waiting.length === 1 ? "One thing needs you:" : `${count(waiting.length, "thing")} need you:`;
  const gaps = shop.gaps.filter(({ about }) => about === "plan" || about === "runs").map((x) => sentence(x.said));
  const unsaid = [...gaps, ais].filter(Boolean).join(" ");
  const each = waiting.map((n) => `${sentence(n.title)} ${n.body}`.trim());
  return {
    text: [said, ...each, ...(unsaid ? [`There may be more. ${unsaid}`] : [])].join("\n\n"),
    ways: waiting.slice(0, 3).map((n) => ({ label: n.title, to: n.to })),
  };
}

function whatIsGoingOn(shop: Shop): Reply {
  const now = [...shop.inFlight, ...shop.trying];
  if (!now.length) return unread(shop, "runs") ?? { text: "Nothing is being built right now." };
  const each = shop.inFlight.map((r) => `${quoted(r)}: ${whereOf(r)}.`);
  return { text: [`${countText(shop)}.`, ...each].join("\n\n"), ways: now.slice(0, 3).map((r) => ({ label: r.label, to: pathOf(r) })) };
}

function planUsed(shop: Shop): Reply {
  const ways = [{ label: "Usage this week", to: "/usage" }];
  if (!shop.plan) return unread(shop, "usage", "computer") ?? { text: "How much of the plan is used isn't recorded, so I can't say." };
  const waits = shop.stopped ? " New builds wait until the week starts again." : "";
  return { text: `${sentence(planLine(shop.plan, shop.now))}${waits}`, ways };
}

function whatStopped(shop: Shop): Reply {
  const waits = [...shop.inFlight.filter((r) => r.standing === "paused" || isWrong(r)), ...shop.pending.filter(isWrong)];
  const stuck = [...waits, ...shop.out.filter(isLeft)];
  if (!stuck.length) return unread(shop, "runs") ?? { text: "No build is stopped." };
  const said = (r: Req) => [r.trouble ?? r.now, r.troubleWhy].filter(Boolean).map((x) => sentence(x!)).join(" ");
  const why = (r: Req) => `${quoted(r)}: ${isLeft(r) ? stoppedLine(r) : said(r)}`;
  return { text: stuck.map(why).join("\n\n"), ways: stuck.slice(0, 3).map((r) => ({ label: r.label, to: pathOf(r) })) };
}

function howToUndo(shop: Shop): Reply {
  if (!shop.can("put-back")) return { text: "Nothing can be undone from here right now, so there is no button for it." };
  const last = shop.kept.slice(0, 3);
  if (!last.length) return unread(shop, "plan") ?? { text: "Nothing was kept yet, so there is nothing to undo." };
  return {
    text: "Open what you kept and undo it there. It is set aside and not thrown away. These are the latest:",
    ways: last.map((r) => ({ label: r.label, to: pathOf(r) })),
  };
}

/** n-dx publishes nothing, so it never says who can or can't see a change. */
function whoSeesIt({ kept: [last] }: Shop): Reply {
  const where = last && whereItIs(last);
  const latest = where ? ` The last one you kept is ${quoted(last)}. ${where}` : "";
  return {
    text: `n-dx doesn't publish anything, so I can't say who sees a change.${latest}`,
    ways: last ? [{ label: last.label, to: pathOf(last) }] : [],
  };
}

const health = (shop: Shop): Reply =>
  (shop.codeUnread && unread(shop, "code"))
  || { text: sentence(healthLine(shop)), ways: [{ label: "Open Project health", to: "/health" }] };
const computer = (shop: Shop): Reply =>
  (!shop.running.length && unread(shop, "computer"))
  || { text: sentence(machineLine(shop)), ways: [{ label: "See this computer", to: "/computer" }] };

/** The first that fits answers. */
const ASKED: [RegExp, (shop: Shop) => Reply][] = [
  [/\bundo\b|\brevert\b|\broll ?back\b|\btake (?:it|that|something) (?:back|out)\b/, howToUndo],
  [/\bpublish|\bdeploy|\bonline\b|\bgo(?:es)? live\b|\bwho (?:can )?sees?\b/, whoSeesIt],
  [/\b(?:customers?|people|visitors|anybody|anyone|everybody|everyone) sees?\b/, whoSeesIt],
  [/\bcustomers? .*\bsee\b/, whoSeesIt],
  [/^what(?:'s| is) this(?: project| app)?$|\babout (?:this|my|the) project\b|^what (?:is|does) (?:this|my|the) project\b/, theProject],
  [/\bneeds? me\b|\bneeds? my\b|\bwaiting (?:on|for) me\b|\bmy attention\b/, whatNeedsMe],
  [/\bstopped\b|\bstuck\b|\bblocked\b|\bpaused\b|\bfail(?:ed|ing)?\b/, whatStopped],
  [/\bplan\b.*\b(?:used|left)\b|\b(?:used|left)\b.*\bplan\b|\busage\b|\bused up\b/, planUsed],
  [/\bbeing built\b|\bbuilding\b|\bhappening\b|\bgoing on\b|\bprogress\b/, whatIsGoingOn],
  [/\bhealth\b|\bworth fixing\b/, health],
  [/\bthis computer\b|\bprograms?\b|\bmemory\b/, computer],
];

/** Questions to start with. Each is offered only while this project's records hold its answer. */
const SUGGESTED: [string, (shop: Shop) => boolean][] = [
  ["What is this project?", (shop) => !!shop.project?.["summary"] || shop.parts.length > 0],
  ["What is being built?", ({ missing }) => !missing("runs")],
  ["Does anything need me?", ({ missing }) => !missing("plan") && !missing("runs")],
  ["How do I undo something?", (shop) => shop.can("put-back") && shop.kept.length > 0],
  ["How much of my plan is used?", (shop) => shop.plan !== undefined],
  ["What does pending work mean?", ({ missing }) => !missing("plan")],
];
export const suggested = (shop: Shop): string[] => SUGGESTED.flatMap(([ask, known]) => (known(shop) ? [ask] : [])).slice(0, 4);

function dontKnow(shop: Shop): Reply {
  const change = shop.can("read") ? "\n\nTo change something, say what you want on Home." : "";
  return {
    text: "I don't know that one. Ask me about a request or a part by its name, what is being built, what needs you, "
      + `or what a word here means.${change}`,
    ...(change ? { ways: [{ label: "Go to Home", to: "/" }] } : {}),
  };
}

export function reply(question: string, shop: Shop): Reply {
  const asked = plain(question), word = wordIn(asked), known = word && WORDS.find(([is]) => is.test(word));
  if (known) return { text: known[1], ...(known[2] ? { ways: [known[2]] } : {}) };
  // A request can be named after a word in one of the Guide's own questions, which are never about that request.
  const own = SUGGESTED.some(([ask]) => plain(ask) === asked), request = own ? undefined : namedIn(asked, shop.requests);
  if (request) return aboutRequest(request, shop);
  if (shop.project && word === plain(shop.project.label)) return theProject(shop);
  const part = namedIn(asked, shop.parts), answer = ASKED.find(([is]) => is.test(asked))?.[1];
  if (answer) return answer(shop);
  return part ? aboutPart(part) : dontKnow(shop);
}
