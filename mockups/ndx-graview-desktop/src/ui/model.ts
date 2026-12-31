import type { Principal } from "@graview/core";
import { useStoreTick } from "@graview/pages";
import type { PageContext } from "@graview/pages";
import type { ShopStore } from "../domain/app.js";
import { STAGE, type Shop, type SketchKind, type StageName } from "../domain/schema.js";
import { NOW, TODAY } from "../data/seed.js";
import { agreed } from "../data/words.js";
import { builderOf, mostOf, NOWHERE, stoppedBy, weekOf } from "../domain/usage.js";

/*
 * THE GRAPH, IN THE WORDS THE PAGES USE. Every page reads the shop through
 * this and none reads the store itself, so a sentence said in two places is
 * the same sentence.
 */
export type Ctx = PageContext<Shop>;
type Node = { id: string; kind: string; label: string } & Record<string, any>;

export const YOU: Principal = { kind: "human", id: "you", roles: ["owner"] };
export const CLAUDE: Principal = { kind: "agent", id: "claude", roles: ["builder"] };
/** How many builds run at once before the next one waits. */
export const SLOTS = 3;

export type Standing = "sort" | "question" | "shape" | "ready" | "held" | "waiting" | "building" | "paused" | "queued" | "trying" | "arrived" | "kept" | /** Undone or stopped, and set aside whole. */ "out";
export interface Line { at: string; stage: StageName; said: string }
export interface Problem { id: string; label: string; where: string; state: "open" | "fixing" | "fixed" | "later" | "not a problem"; why?: string }
export interface Review { id: string; label: string; reads: "the change" | "the fix" | "everything"; state: "reading" | "finished" | "failed"; seconds?: number; by?: string; problems: Problem[] }
export interface Step { id: string; label: string; note?: string; state: "next" | "working" | "done"; stage?: StageName; seconds?: number; undone?: string; log: Line[]; reviews: Review[] }
/** What a line in the log says: "09:38:30 building: Raised the limit". */
const line = (raw: string): Line => { const [, at = "", stage = "building", said = raw] = /^([\d:]+) ([a-z ]+): (.*)$/.exec(raw) ?? []; return { at, stage: stage as StageName, said }; };
/** How much of a step is behind it by the time each stage starts. */
const SHARE = [0.03, 0.12, 0.5, 0.64, 0.74, 0.8, 0.86, 0.96];
export interface Req {
  id: string; label: string; said: string; done: string; plain?: string; question?: string; answer?: string; priority: string; source: string; size: number; plan?: string[]; sketch?: SketchKind; sketchSays?: string[];
  holder?: string; givenBy?: string; by?: string; sentTo?: string; outWas?: "building" | "trying" | "kept"; from?: string; testedHere?: boolean; wouldRun?: string; reply?: "added" | "asked" | "left out"; replySays?: string; overlaps: Node[]; keptOn?: string; used: number; address?: string; trouble?: string; troubleWhy?: string;
  part?: PartNode; after?: Node; standing: Standing; rank?: number; steps: Step[]; at: number; progress: number; ai: Node; now: string; adds: Node[]; fixes: Node[]; order: number;
}
export interface Does { id: string; label: string; state: "works" | "building" | "planned" | "trying"; progress: number; request?: Req }
/** The copies of the project on disk, by whether they can go. A cleanup changes what is left. */
export function worktrees(shop: { leftovers: Node[] }) {
  if (!shop.leftovers.length) return [{ id: "in-use", count: 1, label: "in use", note: "The project's own folder. A build makes a copy, and clears it away after.", mark: "", tone: "go" as const }];
  const gone = (id: string) => shop.leftovers.find((l) => l["id"] === id)?.["state"] === "cleaned";
  const rows: { id: string; count: number; label: string; note: string; mark: string; tone: "go" | "ask" | "off" }[] = [
    gone("copies") ? { id: "copies", count: 1, label: "with nothing to lose", note: "Skipped by the cleanup, because a file in it had just changed", mark: "", tone: "off" } : { id: "copies", count: 23, label: "with nothing to lose", note: "No uncommitted changes, and already in main", mark: "safe to remove", tone: "off" },
    ...(gone("unmerged") ? [] : [{ id: "unmerged", count: 14, label: "unmerged but backed up", note: "Pushed to GitHub", mark: "your call", tone: "off" as const }]),
    { id: "only-copy", count: 9, label: "hold the only copy of some work", note: "Uncommitted, or never pushed", mark: "left alone", tone: "ask" },
    { id: "in-use", count: 3, label: "in use", note: "A build or an open session is working in them", mark: "", tone: "go" },
  ];
  return rows;
}
/** Where a part of the product lives in the code: what it has to itself, and what a change could carry to other parts. */
export function livesIn(shop: { parts: PartNode[]; code: Code[] }, id: string) {
  const part = shop.parts.find((p) => p.id === id);
  if (!part?.lives.length) return undefined;
  const groups = part.lives.map((n) => shop.code.find((c) => c.id === n["id"])!).filter(Boolean);
  const own = groups.filter((c) => c.parts.length === 1), shared = groups.filter((c) => c.parts.length > 1);
  const every = shop.parts.filter((p) => p.lives.length).length;
  const also = (c: Code) => `${c.label} (${c.parts.length === every ? "used by every part" : `also used by ${list(c.parts.filter((l) => l !== part.label))}`})`;
  const said = [own.length ? `The ${part.label} part has ${count(own.length, "group")} of code to itself: ${list(own.map((c) => c.label))}.` : "", shared.length ? `It also uses ${list(shared.map(also))}, and a change there can reach beyond ${part.label}.` : ""].filter(Boolean).join(" ");
  return { part, said, by: new Map(groups.map((c) => [c.id, c.parts.length])) };
}
export interface PartNode { id: string; label: string; one: string; does: Does[]; rules: Node[]; lives: Node[] }
export interface Finding { id: string; label: string; why: string; fix: string; weight: string; state: "open" | "fixing" | "fine"; where: Node[] }
export interface Code { id: string; label: string; one: string; files: number; tier: string; relies: string[]; reliedOn: string[]; parts: string[]; findings: Finding[] }

export function read(store: ShopStore) {
  const g = store.graph as any;
  const all = (kind: string): Node[] => [...g.nodesOfKind(kind)];
  const get = (id: string): Node => g.getNode(id);
  const out = (id: string, edge: string): Node[] => [...g.out(id, edge)];
  const into = (id: string, edge: string): Node[] => [...g.in(id, edge)];
  const byOrder = (a: Node, b: Node) => a.order - b.order;

  const project = all("project").find((p) => p.open) ?? (NOWHERE as Node);
  const others = all("project").filter((p) => !p.open);
  const assistants = all("assistant").filter((a) => a.state !== "not here");
  const claude = get("claude"), builder = builderOf(g) as Node, week = (id: string) => weekOf(g, id);
  const bare = new Map<string, PartNode>();
  const everyPart = all("part").sort(byOrder), leftOut = everyPart.filter((p) => p.leftOut);
  for (const p of everyPart.filter((x) => !x.leftOut)) bare.set(p.id, { id: p.id, label: p.label, one: p.one, does: [], rules: into(p.id, "rule-of"), lives: out(p.id, "lives-in") });

  let rank = 0;
  const inLine = all("request").filter((r) => r.stage === "building").sort((a, b) => (a.turn ?? 0) - (b.turn ?? 0)).map((r) => r.id);
  const requests: Req[] = all("request").sort(byOrder).map((r) => {
    const steps = into(r.id, "step-of").sort(byOrder).map((s) => ({ id: s.id, label: s.label, note: s.note, state: s.state, stage: s.stage, seconds: s.seconds, undone: s.undone, log: (s.log ?? []).map(line),
      reviews: into(s.id, "review-of").sort(byOrder).map((v) => ({ id: v.id, label: v.label, reads: v.reads, state: v.state, seconds: v.seconds, by: out(v.id, "review-by")[0]?.label, problems: into(v.id, "raised-by").sort(byOrder).map((p) => ({ id: p.id, label: p.label, where: p.where, state: p.state, why: p.why })) })),
    }) as Step);
    const doneSteps = steps.filter((s) => s.state === "done").length;
    const runs = into(r.id, "run-of");
    const ai = (runs[0] && out(runs[0].id, "run-by")[0]) ?? claude;
    const part = out(r.id, "about")[0];
    const after = out(r.id, "after").find((x) => x.stage !== "kept");
    const working = steps.find((s) => s.state === "working");
    let standing: Standing;
    if (r.stage === "building") {
      standing = inLine.indexOf(r.id) >= SLOTS && doneSteps === 0 ? "queued" : ai.state === "connected" ? "building" : "paused";
    } else if (["trying", "arrived", "kept", "out"].includes(r.stage)) standing = r.stage;
    else if (!part && r.stage === "idea") standing = "sort";
    else if (r.question) standing = "question";
    else if (r.stage === "idea") standing = "shape";
    else if (after) standing = "waiting";
    else standing = r.holder && r.holder !== "You" ? "held" : "ready";
    const stage = working?.stage ?? "looking", said = working?.log.filter((l) => l.stage === stage) ?? [];
    const inStep = working ? Math.min(0.97, SHARE[STAGE.indexOf(stage)]! + said.length * (stage === "building" ? 0.07 : 0.03)) : 0;
    const now = standing === "paused" ? `Paused: ${ai.label} ${ai.state === "signed out" ? "was signed out" : "is at its limit"}`
      : standing === "queued" ? "Waiting for a free slot"
      : working ? (said.at(-1)?.said ?? nowOf(working)) : "";
    return {
      ...(r as any), used: r.used ?? 0, part: part ? bare.get(part.id) : undefined, after, standing, steps, ai, now,
      at: Math.min(doneSteps + 1, Math.max(steps.length, 1)), progress: ["trying", "arrived", "kept"].includes(r.stage) ? 1 : steps.length ? (doneSteps + inStep) / steps.length : 0,
      overlaps: out(r.id, "overlaps").filter((x) => ["building", "trying", "kept"].includes(x.stage)), adds: out(r.id, "adds"), fixes: out(r.id, "fixes"), ...(standing === "ready" ? { rank: ++rank } : {}),
    } as Req;
  });

  for (const a of all("ability").sort(byOrder)) {
    const part = bare.get(out(a.id, "ability-of")[0]?.id ?? "");
    const request = requests.find((r) => r.standing !== "kept" && r.adds.some((x) => x.id === a.id) && ["building", "paused", "queued", "trying"].includes(r.standing)) ?? requests.find((r) => r.adds.some((x) => x.id === a.id));
    part?.does.push({ id: a.id, label: a.label, state: request?.standing === "trying" ? "trying" : a.state, progress: request?.progress ?? 0, ...(request ? { request } : {}) });
  }
  const parts = [...bare.values()];

  const findings: Finding[] = all("finding").map((f) => ({ id: f.id, label: f.label, why: f.why, fix: f.fix, weight: f.weight, state: f.state, where: out(f.id, "found-in") }));
  const code: Code[] = all("code").sort(byOrder).map((c) => ({
    id: c.id, label: c.label, one: c.one, files: c.files, tier: c.tier, relies: out(c.id, "relies-on").map((x) => x.id), reliedOn: into(c.id, "relies-on").map((x) => x.id),
    parts: into(c.id, "lives-in").map((x) => x.label), findings: findings.filter((f) => f.state !== "fine" && f.where.some((w) => w.id === c.id)),
  }));

  const inFlight = requests.filter((r) => ["building", "paused", "queued"].includes(r.standing)).sort((a, b) => inLine.indexOf(a.id) - inLine.indexOf(b.id));
  const kept = requests.filter((r) => r.standing === "kept").sort((a, b) => (b.keptOn ?? "").localeCompare(a.keptOn ?? ""));
  const pending = requests.filter((r) => ["sort", "question", "shape", "ready", "held", "waiting"].includes(r.standing));

  const running = all("running").sort(byOrder).map((r) => ({ ...r, parent: out(r.id, "started-by")[0]?.id as string | undefined, cleanup: out(r.id, "cleaned-with")[0]?.id as string | undefined }) as Node & { parent?: string; cleanup?: string });
  const leftovers = all("leftover").sort(byOrder);
  const cleanedCopies = leftovers.filter((l) => l.state === "cleaned").reduce((n, l) => n + (l.copies ?? 0), 0);
  const machine = {
    programs: running.reduce((n, r) => n + r.count, 0),
    memory: running.reduce((n, r) => n + r.memory, 0),
    ports: running.reduce((n, r) => n + (r.ports ?? 0), 0),
    copies: leftovers.length ? 49 - cleanedCopies : 1,
    behind: running.filter((r) => r.state === "left behind").reduce((n, r) => n + r.count, 0),
  };

  return {
    /** The assistant that builds, its plan this week, and why no new build may start, if none may. */
    builder, week, plan: week(builder.id), stopped: stoppedBy(g),
    /** What a finished build usually takes of a week's plan. */
    typical: ((done) => done.reduce((n, r) => n + r.used, 0) / Math.max(1, done.length) || 0.01)(requests.filter((r) => ["trying", "kept"].includes(r.standing) && r.used)),
    most: (id: string) => mostOf(get(id) ?? {}), more: (id: string) => get(id)?.["more"] as number | undefined,
    /** Nobody has kept a result here yet, so the pages lead the way to one. */
    first: !!project.id && !project["firstKept"],
    /** Who set this project up, when this is a teammate's copy of it. */
    mate: project["startedBy"] as string | undefined,
    project, others, assistants, claude, parts, /** What somebody said the project doesn't have. */ leftOut, requests, pending, inFlight, trying: requests.filter((r) => r.standing === "trying"), /** What teammates sent, not decided yet. */ arrived: requests.filter((r) => r.standing === "arrived"), kept, /** Undone or stopped, and there to be put back. */ out: requests.filter((r) => r.standing === "out"), findings, code, running, leftovers, machine,
    checks: all("check").sort(byOrder), saves: (id: string) => into(id, "run-of").map((r) => ({ run: r, ai: out(r.id, "run-by")[0]!, saves: into(r.id, "saved-by") })),
    request: (id: string) => requests.find((r) => r.id === id), part: (id: string) => parts.find((p) => p.id === id),
    files: code.reduce((n, c) => n + c.files, 0),
  };
}
export type ShopWords = ReturnType<typeof read>;

export function useShop(context: Ctx): ShopWords {
  useStoreTick(context.store);
  return read(context.store as unknown as ShopStore);
}

/** Runs one act as the person at the desk, and says so when it is refused. */
export function act(store: Ctx["store"], name: string, args: Record<string, unknown>, author: Principal = YOU): boolean {
  try {
    const result = (store as any).apply({ name, args }, { author });
    if (result?.ok !== false) return true;
    console.warn(`${name} was refused:`, result);
  } catch (refused) {
    if (!["PermissionDeniedError", "ActRefusal"].includes((refused as Error).name)) throw refused;
  }
  return false;
}

/* ---------------------------------------------------- other people */

export const yours = (r: Req) => r.source.startsWith("You");
export interface Person { name: string; line: string; has: Req[]; sent: Req[] }
/** Everybody the records name besides you: what they did here, and what they have now. */
export function people(shop: ShopWords): Person[] {
  const names = new Set([shop.mate, ...shop.requests.flatMap((r) => [r.by, r.from, r.holder, r.source.split(" · ")[0]])].filter((n): n is string => !!n && n !== "You" && n !== "n-dx"));
  return [...names].map((name) => {
    const made = shop.kept.filter((r) => r.by === name).length, asked = shop.requests.filter((r) => r.source.startsWith(name)).length;
    const did = [name === shop.mate ? "started it" : "", made ? `made ${count(made, "change")}` : asked ? `asked for ${count(asked, "thing")}` : ""].filter(Boolean).join(" and ");
    return { name, line: did ? `${did[0]!.toUpperCase()}${did.slice(1)}.` : "", has: shop.pending.filter((r) => r.holder === name), sent: shop.arrived.filter((r) => r.from === name) };
  });
}
/** "You kept it yesterday", or whoever did. */
export const keptBy = (r: Req) => r.from ? `You added it ${ago(r.keptOn)}` : `${r.by ?? "You"} kept it ${ago(r.keptOn)}`;

/* ---------------------------------------------------------- in words */

/** The one line about a stage that has nothing of its own to say yet. */
export function nowOf(s: Step): string {
  const first = s.reviews.filter((v) => v.reads === "the change"), done = first.filter((v) => v.state !== "reading").length, found = first.flatMap((v) => v.problems);
  switch (s.stage) {
    case "building": return "Writing the change on its own copy";
    case "reviewing": return done < first.length ? `${done} of ${first.length} reviewers done` : found.length ? `The reviewers raised ${count(found.length, "possible problem")}` : "The reviewers raised nothing";
    case "fixing": return `Working through ${count(found.length, "possible problem")}`;
    case "checking": return s.undone ? "The fix was undone" : "Reading only what the fix changed";
    case "second opinion": return `${s.reviews.at(-1)?.by ?? "Another AI"} is reading all of it`;
    case "testing": return "Starting the automatic tests";
    case "saving": return "Saving this step";
    default: return "Reading what this step touches";
  }
}
/** What became of the things reviewers raised: "3 were fixed and 1 was not a problem". Raised is not the same as real. */
export function tally(found: Problem[]): string {
  const is = (x: Problem["state"]) => found.filter((p) => p.state === x).length, not = is("not a problem");
  return list([[is("fixed"), is("fixed") === 1 ? "was fixed" : "were fixed"], [is("later"), is("later") === 1 ? "is left for you" : "are left for you"], [not, not === 1 ? "was not a problem" : "were not problems"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`));
}
/** What reviewers raised that nobody fixed. It is the person's to decide on, so it is never folded away. */
export const leftIn = (r: Req) => r.steps.flatMap((s) => s.reviews.flatMap((v) => v.problems)).filter((p) => p.state === "later");
/** How the checks of a finished request went, in the fewest true words. A tick is only for all of them. */
export function checksOf(r: Req): { tone: "go" | "ask"; said: string } {
  const left = leftIn(r).length, missing = r.steps.flatMap((s) => s.reviews).filter((v) => v.state === "failed").length, yours = agreed(r).filter((l) => l.by === "you").length;
  return r.trouble ? { tone: "ask", said: "1 thing to look at, other checks passed" } : left ? { tone: "ask", said: `${count(left, "problem")} left for you, all tests passed` } : missing ? { tone: "ask", said: `All tests passed, ${count(missing, "review")} never came back` } : yours ? { tone: "go", said: `All tests passed, ${count(yours, "thing")} for you to check` } : { tone: "go", said: "All checks passed" };
}
/** Who can see a result, said wherever one is kept. n-dx saves changes and publishes nothing, so it never says more than that. */
export function whoSees(shop: ShopWords, r?: Req): { lead: string; rest: string } {
  const { project, mate } = shop, name = project.label, out = /customer/i.test(String(project["users"])) ? "Customers" : "Other people";
  if (project.id === "sample") return { lead: "This is practice, so only you see it.", rest: "" };
  if (project.id === "new") return { lead: "Only this computer has it.", rest: "Nobody else can open it until you put it online. n-dx doesn't do that for you." };
  if (r && r.standing !== "kept") return { lead: "Only you can see this for now.", rest: `Keeping it saves it to ${name}. ${out} see it once you publish ${name}, the way you do now.` };
  if (r && (r.reply === "added" || r.from)) return { lead: `Everybody who works on ${name} has this.`, rest: `${out} see it once ${name} is published. If your website updates itself from the shared copy, that happens on its own.` };
  if (r && mate && !r.by) return { lead: `Only your copy of ${name} has this.`, rest: `${r.sentTo ? `${r.sentTo} has it to try` : `${mate} gets it when you send it`}. ${out} see it after it is added and published.` };
  if (r?.keptOn && r.keptOn < TODAY) return { lead: `It's saved to ${name}.`, rest: `${out} see it if you have published ${name} since you kept it. n-dx doesn't publish, so it can't tell.` };
  return { lead: `${out} don't see this yet.`, rest: `It's saved to ${name} on this computer. They see it once you publish ${name}, the way you do now. n-dx doesn't publish it for you.` };
}
/** What the reviews of a request came to, for its result. Nothing raised is never said as nothing wrong. */
export function reviewed(r: Req): string {
  const all = r.steps.flatMap((s) => s.reviews), found = all.flatMap((v) => v.problems), failed = all.filter((v) => v.state === "failed").length;
  if (!all.length) return "Not recorded";
  return `Three reviewers for each step${failed ? `, and ${count(failed, "review")} never came back` : ""}. ${found.length ? `${count(found.length, "possible problem")} raised: ${tally(found)}` : "Nothing was raised"}`;
}

export const today = TODAY;
const DAY = 86_400_000;
const at = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
export function ago(iso: string | undefined): string {
  if (!iso) return "";
  const days = Math.round((at(TODAY) - at(iso)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `on ${new Date(at(iso)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}`;
  if (days < 28) return days < 14 ? "last week" : `${Math.round(days / 7)} weeks ago`;
  const then = new Date(at(iso)), now = new Date(at(TODAY)), months = (now.getUTCFullYear() - then.getUTCFullYear()) * 12 + now.getUTCMonth() - then.getUTCMonth();
  return months <= 1 ? "last month" : `in ${then.toLocaleDateString("en-US", { month: "long", ...(months < 12 ? {} : { year: "numeric" }), timeZone: "UTC" })}`;
}
export const daysAgo = (iso: string) => Math.round((at(TODAY) - at(iso)) / DAY);
/* The plan's week, which begins and ends when the plan says. */
const time = (iso: string) => Date.parse(`${iso}Z`);
export const day = (ai: Node) => new Date(time(ai["resets"])).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
/** "Monday at 9:00 am" */
export const again = (ai: Node) => `${day(ai)} at ${new Date(time(ai["resets"])).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).toLowerCase()}`;
/** How much will be used by the end of the week if it goes on like this. */
export const soFar = (used: number, ai: Node) => (used * (time(ai["resets"]) - time(ai["began"]))) / Math.max(1, time(NOW) - time(ai["began"]));
/** The day it would reach `to` at this pace, or undefined when the week ends first. */
export function runsOut(used: number, to: number, ai: Node): string | undefined {
  if (used >= to || soFar(used, ai) < to) return undefined;
  const then = time(ai["began"]) + ((time(NOW) - time(ai["began"])) * to) / used;
  return new Date(then).toISOString().slice(0, 10) === TODAY ? "later today" : `on ${new Date(then).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}`;
}
export const share = (n: number) => `${n > 0 && n < 0.01 ? (n * 100).toFixed(1) : Math.round(n * 100)}%`;
export const ofPlan = (n: number) => `${share(n)} of this week's plan`;
/** The plan starts again every week, so only something from this week used "this week's". */
export const usedOf = (r: Req) => (r.standing === "kept" && daysAgo(r.keptOn ?? TODAY) >= 7 ? `${share(r.used)} of a week's plan` : ofPlan(r.used));
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const list = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

export function countText(shop: ShopWords): string {
  if (!shop.inFlight.length) return shop.trying.length + shop.arrived.length ? `${shop.trying.length + shop.arrived.length} ready to try` : "Nothing building";
  const is = (s: Standing) => shop.inFlight.filter((r) => r.standing === s).length;
  const said = [`${is("building")} building`];
  if (is("paused")) said.push(`${is("paused")} paused`);
  if (is("queued")) said.push(`${is("queued")} waiting`);
  return said.join(" · ");
}

/** Another project opens in its own right, as it would from its own folder: a new page, not a new tab in this one. */
export const hrefOf = (project: string, ready = false) => (project === "my-shop" ? "/" : `/?project=${project}${ready ? "&ready=1" : ""}`);
/** "practice-shop" as its own pages would write it: "Practice Shop". */
export const siteName = (label: string) => label.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/* ---------------------------------------------- what needs the person */

export interface Need { id: string; tone: "ask" | "stop"; kind: string; title: string; body: string; action: string; to?: string; guide?: string; elsewhere?: boolean }

/** Derived from the records every time, so nothing "needs you" after it is dealt with. */
export function needs(shop: ShopWords, extra: { leftovers?: boolean; elsewhere?: boolean; quiet?: readonly string[] } = {}): Need[] {
  const said: Need[] = [];
  for (const ai of shop.assistants) {
    if (ai.state === "connected") continue;
    const held = shop.inFlight.filter((r) => r.ai.id === ai.id && r.standing === "paused");
    const out = ai.state === "signed out";
    if (!out && shop.week(ai.id).used >= 1) {
      if (ai.id !== shop.builder.id && !held.length) continue; // dealt with: another assistant builds now
      said.push({ id: `${ai.id}-week`, tone: "stop", kind: "Plan used up", title: `This week's ${ai.label} plan is used up`, body: `${held.length ? `${list(held.map((r) => `“${r.label}”`))} ${held.length === 1 ? "is" : "are"} paused and nothing was lost. ` : ""}${ai.id === shop.builder.id ? `New builds wait until ${again(ai)}.` : `It starts again ${again(ai)}.`}`, action: "See options", to: "/usage" });
      continue;
    }
    said.push({
      id: ai.id, tone: "stop", kind: "AI blocked", guide: ai.id, action: out ? "Get help" : "See options",
      title: out ? `${ai.label} was signed out` : `${ai.label} reached its usage limit`,
      body: out ? (held.length ? `${list(held.map((r) => `“${r.label}”`))} ${held.length === 1 ? "is" : "are"} paused. Nothing was lost.` : "Nothing was running, so nothing was lost.") : `It resets at ${ai.until ?? "a later time"}.`,
    });
  }
  if (shop.stopped === "limit") said.push({ id: "limit", tone: "stop", kind: "Limit reached", title: `${shop.project.label} reached its weekly limit`, body: `It used the ${share(shop.most(shop.project.id)!)} you allowed. New builds wait until ${again(shop.builder)}.`, action: "See options", to: "/usage" });
  // Somebody is waiting to hear, so it comes before what only you are waiting for.
  for (const r of shop.arrived) said.push({ id: `sent-${r.id}`, tone: "ask", kind: `From ${r.from}`, title: `${r.from} sent you ${r.label}`, body: r.overlaps[0] ? `It changes the same place as your “${r.overlaps[0].label}”.` : r.testedHere ? "You tried it, and every test passes." : r.done, action: r.testedHere ? "Decide" : "Look at it", to: `/result/${r.id}` });
  for (const r of shop.kept.filter((x) => x.sentTo && x.reply === "asked")) said.push({ id: `asked-${r.id}`, tone: "ask", kind: `From ${r.sentTo}`, title: `${r.sentTo} asked for a change to ${r.label}`, body: `“${r.replySays}”`, action: "Look at it", to: `/result/${r.id}` });
  for (const r of shop.trying) said.push({ id: `try-${r.id}`, tone: "ask", kind: "Result ready", title: r.trouble ? `${r.label} needs one thing first` : `${r.label} is ready to try`, body: r.trouble ?? (checksOf(r).tone === "go" ? `${count(r.steps.length, "step")} finished. ${checksOf(r).said}.` : `${checksOf(r).said}.`), action: r.trouble ? "Look at it" : "Try it", to: `/result/${r.id}` });
  for (const r of shop.requests.filter((x) => x.standing === "question" && (!shop.mate || yours(x)))) said.push({ id: `ask-${r.id}`, tone: "ask", kind: "Question", title: `${r.label} needs an answer`, body: "One question before this can start.", action: "Answer", to: `/ask/${r.id}` });
  if (extra.leftovers && shop.machine.behind) said.push({ id: "leftovers", tone: "ask", kind: "Cleanup", title: `${shop.machine.behind} leftover programs are using 2.6 GB`, body: "Nothing owns them. A test run left them behind yesterday.", action: "Review", to: "/computer/clean-up" });
  if (extra.elsewhere) said.push({ id: "elsewhere", tone: "ask", kind: "Another project", title: "practice-shop: “Dark mode” is ready to try", body: "This is in a different project from the one you have open.", action: "Go there", to: hrefOf("sample", true), elsewhere: true });
  return said.filter((n) => !extra.quiet?.includes(n.id));
}

export const healthLine = (shop: ShopWords) => {
  const open = shop.findings.filter((f) => f.state === "open").length;
  const fixing = shop.findings.filter((f) => f.state === "fixing").length;
  return `${open ? `${count(open, "thing")} worth fixing` : "Nothing to fix"}${fixing ? ` · ${fixing} being fixed` : ""}`;
};
