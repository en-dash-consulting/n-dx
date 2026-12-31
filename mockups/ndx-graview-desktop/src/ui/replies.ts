import { asksUs, missing, sense } from "../data/asks.js";
import { drafts, pricesNow } from "../data/words.js";
import { again, ago, count, countText, list, needs, share, whoSees, type Req, type ShopWords } from "./model.js";

/*
 * WHAT THE GUIDE SAYS. Every answer comes from the records, and ends at the
 * place where something can be done about it. When it doesn't know, it says
 * so: "everything is running normally" is never the answer to a question it
 * did not understand.
 */
export interface Link { label: string; to: string }
export interface Reply { text: string; links?: Link[]; card?: "builds" | "needs" | "usage" | "draft"; draft?: string }

/** Words n-dx uses that a newcomer has not met. */
const WORDS: [RegExp, string, Link?][] = [
  [/left ?overs?\b/, "A leftover is a program or a folder that something on this computer started and nothing uses any more, like a preview that was never closed. Nothing of yours is in the ones marked safe to stop.", { label: "See what is left over", to: "/computer/clean-up" }],
  [/work ?trees?\b|\bcop(?:y|ies)\b/, "A worktree is a second copy of your project's folder. Each build works in its own, so your project stays as it is until you keep the result.", { label: "See them", to: "/computer" }],
  [/\bports?\b/, "A port is a numbered door on this computer. Each program that shows a page, like a preview of your shop, takes one while it runs.", { label: "See what is using them", to: "/computer" }],
  [/\bsteps?\b/, "A step is one small piece of a request. Each one is built, reviewed, tested and saved on its own, so if one goes wrong the ones before it are still good."],
  [/save ?points?\b/, "A save point is your project exactly as it was before a build started. Undo goes back to it."],
  [/second opinion/, "A second opinion is a different AI reading the finished step, when you have two connected."],
  [/\breviews?\b|\breviewers?\b/, "After each step is written, three fresh reviewers read it without seeing each other's notes. What they find is fixed, and then the fix is checked too."],
  [/pending work/, "Pending work is everything you have asked for that isn't built yet. Nothing there starts until you say so.", { label: "Open Pending work", to: "/pending" }],
  [/part of (?:the|my) (?:product|project)|\bparts?\b/, "A part is one area of your project, the way somebody using it would name it. Each request belongs to one.", { label: "See the parts", to: "/about" }],
];

/** One request, as somebody would explain where it has got to. */
function about(r: Req, shop: ShopWords): Reply {
  const name = `“${r.label}”`, at = (to: string, label: string): Link[] => [{ label, to }];
  switch (r.standing) {
    case "question": return { text: `${name} can't start until one thing is settled: ${r.question} I'd only be guessing if I picked for you.`, links: at(`/ask/${r.id}`, "Answer it") };
    case "shape": case "sort": return { text: `${name} is an idea that nobody has described closely enough to build. A minute on its page settles that.`, links: at(`/ask/${r.id}`, "Open it") };
    case "ready": return { text: `${name} is ready to build, in about ${count(r.size, "step")}. It waits until you press Build now.`, links: at(`/ask/${r.id}`, "Open it") };
    case "waiting": return { text: `${name} builds on “${r.after?.label}”, so it starts once that one is kept.`, links: at(`/ask/${r.id}`, "Open it") };
    case "held": return { text: `${r.holder} is already on ${name}, so building it here would make it twice.`, links: at("/pending", "Open Pending work") };
    case "building": case "queued": return { text: `${name} is on step ${r.at} of ${r.steps.length}. ${r.now}.`, links: at(`/building/${r.id}`, "Watch it") };
    case "paused": return { text: `${name} is paused. ${r.now.replace(/^Paused: /, "")}. Nothing was lost.`, links: at(`/building/${r.id}`, "Open it") };
    case "arrived": return { text: `${r.from} built ${name} and sent it to you. It isn't part of your project until you add it.`, links: at(`/result/${r.id}`, "Look at it") };
    case "trying": return { text: `${name} is built and waiting for you to try. ${r.trouble ? `${r.trouble} ` : ""}${whoSees(shop, r).lead}`, links: at(`/result/${r.id}`, "Try it") };
    case "kept": return { text: `${name} was kept ${ago(r.keptOn)}. ${whoSees(shop, r).lead} ${whoSees(shop, r).rest}`.trim(), links: at(`/result/${r.id}`, "Open it") };
    case "out": return { text: `${name} is set aside as it was. It can be put back without building it again.`, links: at(`/result/${r.id}`, "Open it") };
  }
}
/** A request named in a question, the longest name first. */
const named = (s: string, shop: ShopWords) => [...shop.requests].sort((a, b) => b.label.length - a.label.length).find((r) => s.includes(r.label.toLowerCase()));

export function reply(q: string, shop: ShopWords, waiting = needs(shop).length): Reply {
  const s = q.toLowerCase().replace(/[’]/g, "'"), { project } = shop, name = project.label, asks = asksUs(q) || /\?\s*$/.test(q), going = shop.inFlight[0];
  const draft = (): Reply => shop.parts.length && !drafts(q, shop) ? { text: missing(q, pricesNow(shop.kept)).question, links: [{ label: "Answer it on the Ask page", to: `/ask?say=${encodeURIComponent(q)}` }] } : { text: "Here is what I understood. Check it, then start it or keep it for later.", card: "draft", draft: q.replace(/[.!]+$/, "") };
  const usage = (): string => { const { plan, builder } = shop, most = shop.most(project.id), mine = plan.projects.find((p) => p.id === project.id)?.used ?? 0; return `${share(plan.used)} of this week's ${builder.label} plan is used, and it starts again ${again(builder)}. ${name} used ${share(mine)}${most === undefined ? "" : `, and it can use up to ${share(most)}`}. ${share(builder["windowLeft"])} of ${builder.label}'s current 5-hour window is left.`; };

  const r = named(s, shop);
  if (r && (asks || s.trim().replace(/[?.!“”"]/g, "") === r.label.toLowerCase())) return about(r, shop);
  if (/\b(?:something|this|that|it|about page|summary)(?:'s| is| looks)? (?:wrong|not right|incorrect|a mistake)|isn't (?:right|correct|true)|\b(?:we|it|the shop) (?:don't|doesn't|do not|does not) (?:have|sell|take|offer|do)\b|you got .*wrong/.test(s)) return { text: `If what n-dx says about ${name} is wrong, change it where it is written, and every request after that uses the right words. If something in ${name} itself is broken, ask for it to be fixed.`, links: [{ label: `Correct About ${name}`, to: "/about?correct=1" }, { label: "Something is broken", to: `/ask?say=${encodeURIComponent("Something is broken")}` }] };
  if (asks && /\blive\b|\bonline\b|\bpublish|\bdeploy|\binternet\b|(?:customers?|people|visitors|anybody|anyone|everybody|everyone|others?) (?:already )?(?:see|use|open|reach)|who (?:can )?sees?/.test(s)) { const w = whoSees(shop, shop.kept[0]); return { text: `n-dx doesn't publish anything. What you keep is saved to ${name} on this computer. ${project.id === "my-shop" ? `Customers see it once you publish ${name}, the way you do now.` : w.rest || w.lead}\n\nSo nothing you build or keep here changes what they see until then.` }; }
  if (/\bundo\b|\brevert\b|\bgo back\b|roll ?back|\btake (?:it |that |something )?(?:back|out)\b|change my mind/.test(s)) { const last = shop.kept.filter((x) => !x.by).slice(0, 3); return { text: last.length ? "Open what you kept and press Undo. It is set aside, not thrown away, so you can put it back later. These are the latest:" : "There is nothing to undo yet. Once you keep a result, Undo is on its page, and what you take out can be put back.", ...(last.length ? { links: last.map((x) => ({ label: x.label, to: `/result/${x.id}` })) } : {}) }; }
  if (asks && /\bbreak|\bruin|\bdamage|\bmess (?:it |this |things )?up|\blose\b|\bsafe\b/.test(s)) return { text: `No. Every build works on its own copy, and ${name} is saved before it starts. Nothing joins ${name} until you press Keep it, and you can undo that too.${project.id === "sample" ? " This one is only for practice anyway." : " Your customers see nothing until you publish."}` };
  if (asks && /\b(?:stop|cancel|pause)\b/.test(s) && !/\bwhy\b|\bdid\b/.test(s)) return { text: "Open the build and press Stop. What is built so far is set aside, and you can carry on from there later.", ...(going ? { links: [{ label: `Open “${going.label}”`, to: `/building/${going.id}` }] } : {}) };
  const word = asks && !/how many|how much/.test(s) && /^what(?:'s| is| are| does)|mean/.test(s) ? WORDS.find(([is]) => is.test(s)) : undefined;
  if (word) return { text: word[1], ...(word[2] ? { links: [word[2]] } : {}) };
  if (/what (?:is|does) (?:this|my|the) (?:project|shop|site|website|app|page)|what is this\b|put together|about (?:this|my)\b|walk me/.test(s)) return { text: shop.parts.length ? `${project["summary"]}\n\nIt has ${count(shop.parts.length, "part")}: ${list(shop.parts.map((p) => p.label.toLowerCase()))}. Ask me about any of them, or open About to look around.` : `${project["summary"]}\n\nThere is nothing in it yet.`, links: [{ label: `About ${name}`, to: "/about" }] };
  if (/\b(?:runs?|ran|running) out\b|\bused? up\b|\bover (?:the|my) limit\b/.test(s)) return { text: `Builds stop where they are, and nothing is lost. They can go on when the plan starts again ${again(shop.builder)}, or right away on another AI if you have one connected. ${usage()}`, card: "usage" };
  if (!asks && (sense(q) || /^(?:add|make|build|create|change|fix|put|remove|update|let|show|sell|mark|raise|lower)\b/.test(s) || (shop.parts.length && drafts(q, shop)))) return draft();
  if (/\bneeds?\b|waiting (?:on|for) me|attention/.test(s)) return waiting ? { text: waiting === 1 ? "One thing is waiting on you:" : `${waiting} things are waiting on you:`, card: "needs" } : { text: "Nothing needs you right now. I'll tell you the moment something does." };
  if (/\bdoing\b|right now|\bprogress\b|\bbuilding\b|\bready\b|how long/.test(s)) return { text: `${countText(shop)}.`, ...(shop.inFlight.length ? { card: "builds" as const } : {}), ...(!shop.inFlight.length && shop.trying[0] ? { links: [{ label: `Try “${shop.trying[0].label}”`, to: `/result/${shop.trying[0].id}` }] } : {}) };
  if (/\bus(?:e|ed|age|ing)\b|\bplan\b|\bleft\b|\blimit\b|\bspen[dt]\b|\bcosts?\b|\bmoney\b/.test(s)) return { text: usage(), card: "usage" };
  if (/\bstop(?:ped)?\b|\bblock(?:ed)?\b|\bstuck\b|\bpaused?\b/.test(s)) {
    if (shop.stopped === "limit") return { text: `Nothing is broken. ${name} reached the weekly limit you set, so new builds wait. You can let it use more on the usage page.`, card: "usage" };
    const out = shop.assistants.find((a) => a.state !== "connected");
    return { text: out ? `${out.label} ${out.state === "signed out" ? "was signed out on this computer at 9:41, so its builds could not go on. Signing in picks them up again." : `is at its limit until ${out.until}.`}` : `Nothing is stopped. ${countText(shop)}.` };
  }
  if (/\bcareful\b|\brisk|\bhealth\b/.test(s)) return { text: shop.findings.filter((f) => f.state === "open").map((f) => `${f.label}. ${f.why}`).join("\n\n") || "Nothing needs care right now.", links: [{ label: "Open Project health", to: "/health" }] };
  const part = shop.parts.find((p) => s.includes(p.label.toLowerCase()));
  if (part) return { text: `${part.label}: ${part.one} It ${part.does.filter((d) => d.state === "works").length ? `already does ${count(part.does.filter((d) => d.state === "works").length, "thing")}` : "does nothing yet"}.`, links: [{ label: `Open ${part.label}`, to: `/about/${part.id}` }] };
  return { text: `I don't know that one. I can tell you what is building, what needs you, what a word means here, how to undo something and how much of your plan is used.\n\nTo change ${name}, say what you want in one sentence.` };
}
