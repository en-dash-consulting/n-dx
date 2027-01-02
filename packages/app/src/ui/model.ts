import { useStoreTick, type PageContext } from "@graview/pages";
import type { AgreedLine, AppActName, Planless, ToSave, WhereItIs } from "../contract.js";
import type { AppStore } from "../domain/app.js";
import type { AppSchema, StageName } from "../domain/schema.js";
import { splitOf, weekOf, type Rec, type Records } from "../domain/usage.js";
import type { Said } from "../source/store.js";
import { useLive } from "./live-context.js";

/*
 * THE GRAPH, IN THE WORDS THE PAGES USE. Every page reads the project through
 * this and none reads the store itself, so a sentence said in two places is
 * the same sentence. A field the records lack is undefined here, and the page
 * does without it.
 */
export type Ctx = PageContext<AppSchema>;

export type Standing =
  | "sort" | "question" | "shape" | "ready" | "held" | "waiting"
  /** Agreed on, and n-dx won't start it on its own. */
  | "parked"
  | "building" | "paused" | "queued" | "trying" | "kept"
  /** Undone or stopped, and set aside whole. */
  | "out";
export type Outcome = "open" | "fixing" | "fixed" | "later" | "not a problem";
/** Something a reviewer raised. `where` is a file's name. */
export interface Problem { id: string; label: string; where?: string; state: Outcome; why?: string }
export interface Review {
  id: string; label: string; reads: "the change" | "the fix" | "everything";
  /** "failed" is one that never answered. */
  state: "reading" | "finished" | "failed";
  problems: Problem[];
}
export interface Line { at: string; stage: string; said: string }
export interface Step {
  id: string; label: string; state: "next" | "working" | "done"; undone?: string; note?: string; log: Line[];
  /** Everybody who read its change, in order. Empty when nobody did. */
  reviews: Review[];
  /** Where it is, and every stage it recorded. */
  stage?: StageName; stages?: StageName[];
  /** When its build began while that is going, and how long it took after. */
  startedAt?: string; seconds?: number;
}
/** One build of a request. "finished" is one that did its work: a record that ended and failed is "failed" here. */
export interface Run {
  id: string; state: "working" | "waiting" | "finished" | "failed"; startedAt?: string; seconds?: number; ai?: Rec;
  /** What it wrote to the project's history. */
  saves: { id: string; label: string; ref: string }[];
}
export interface Req {
  id: string; label: string; stage: string; standing: Standing;
  done: string[]; question?: string; answer?: string; trouble?: string; troubleWhy?: string; stuck?: boolean; elsewhere?: boolean;
  size?: number; keptOn?: string; holder?: string;
  /** What was agreed once it is built, with who can say each line is so. */
  lines?: AgreedLine[];
  /** The words it was asked for in. */
  said?: string;
  /** What it was when it was set aside. */
  outWas?: "building" | "trying" | "kept";
  /** What its build had done before it was stopped or failed can still be set aside. */
  stillInFolder?: boolean;
  /** It is built, and what its last step made is not saved in the project yet. */
  notSaved?: boolean;
  /** The person's own files that a build changed. `troubleWhy` is about them then, and also when there is no `trouble`. */
  filesKept?: string[];
  /** Unsaved files its last build is about, which can be saved in the project. */
  toSave?: ToSave;
  /** What will be different, in a sentence or two. */
  plain?: string;
  /** The steps it would be built in, before it has any of its own. */
  plan?: string[];
  where?: WhereItIs;
  part?: Rec; adds: Rec[];
  /** What has to be kept before it, and the first of those. */
  waitsFor: Rec[]; after?: Rec;
  /** Where it comes in the plan's own order. */
  order?: number;
  /** Its turn in the plan, or what keeps it from having one. */
  turn?: number; held?: "failed" | "no steps" | "no part" | "put off" | "blocked" | "waits" | "nothing to wait for";
  /** Its number in line: its turn, when it is ready to build. A request that isn't can have a turn between two of these. */
  rank?: number;
  steps: Step[];
  /** Newest first. */
  runs: Run[];
  /** The step it is on, from 1. */
  at: number;
  /** Finished steps out of all of them: the only progress that is recorded. */
  progress: number;
  /** The assistant that builds it, when that is known. */
  ai?: Rec;
  /** What it is doing, in one line. Empty when nobody can tell. */
  now: string;
}

/** One thing the product does. "trying" is one whose request is built and waits for the person. */
export interface Does {
  id: string; label: string; state: "works" | "building" | "planned" | "trying";
  /** The request that adds it, when that is recorded. */
  request?: Req;
}
/** A part of the product, and how many of the things it is for work today. */
export interface Part { id: string; label: string; one?: string; leftOut?: boolean; works: number; does: Does[]; rules: Rec[] }

/** Something the analysis found worth fixing. */
export interface Finding {
  id: string; label: string; why?: string; fix?: string; weight: "serious" | "worth a look"; state: "open" | "fixing" | "fine";
  /** The groups of code it was found in. */
  where: Rec[];
  /** The request that fixes it, once there is one. */
  request?: Rec;
}
/** A group of files that work together. */
export interface CodeGroup {
  id: string; label: string; one?: string; files: number; tier?: "seen" | "underneath" | "shared";
  relies: Rec[]; reliedOn: Rec[];
  /** What is worth fixing in it, without what somebody said is fine. */
  findings: Finding[];
}
/** Something n-dx has running on this computer, and what it started in turn. */
export interface Program {
  id: string; label: string; note?: string; state: "fine" | "idle" | "worth a look" | "left behind"; count: number;
  memory?: number; port?: string; since?: string; mark?: string; started: Program[];
}

/** Something went wrong with it. A build on another computer has a sentence about that, and nothing wrong with it. */
export const isWrong = (r: Pick<Req, "trouble" | "elsewhere">) => !!r.trouble && !r.elsewhere;

/** Its build was stopped, and what that had done could not be set aside. Its `trouble` says so. */
export const isLeft = (r: Pick<Req, "standing" | "outWas" | "trouble">) => r.standing === "out" && r.outWas === "building" && !!r.trouble;

/** Where a request opens, wherever its name is pressed: where it is settled, or its own page when there is nothing to settle. */
export function pathOf({ id, standing, trouble }: Pick<Req, "id" | "standing" | "trouble">): string {
  if (standing === "question") return `/ask/${id}`;
  if (standing === "trying" || standing === "kept") return `/result/${id}`;
  const going = standing === "building" || standing === "paused" || standing === "queued";
  if (going || (trouble && standing !== "out")) return `/building/${id}`;
  return `/requests/${id}`;
}

/** What a line in the log says: "09:38:30 building: Raised the limit". */
const lineOf = (raw: string): Line => {
  const [, at = "", stage = "", said = raw] = /^([\d:]+) ([a-z ]+): (.*)$/.exec(raw) ?? [];
  return { at, stage, said };
};
/** Finish lines are recorded as one text, a line for each. */
const finishLines = (done: unknown) => (typeof done === "string" ? done.split("\n").map((l) => l.trim()).filter(Boolean) : []);
const byOrder = (a: Rec, b: Rec) => Number(a["order"] ?? 0) - Number(b["order"] ?? 0);

interface Around {
  part: Rec | undefined; after: Rec | undefined; run: Run | undefined; ai: Rec | undefined;
  /** Whether the project has parts to sort into. */
  sorted: boolean;
}
/** Where a request stands, from its own fields and what it is linked to. */
function standingOf(r: Rec, { part, after, run, ai, sorted }: Around): Standing {
  const stage = String(r["stage"]);
  if (stage === "building") {
    // What an AI can do on this computer says nothing about a build on another one.
    if (r["elsewhere"]) return "building";
    return run?.state === "waiting" ? "queued" : ai && ai["state"] !== "connected" ? "paused" : "building";
  }
  if (stage === "trying" || stage === "kept" || stage === "out") return stage;
  if (r["question"]) return "question";
  if (stage === "idea") return part || !sorted ? "shape" : "sort";
  if (after) return "waiting";
  if (r["holder"]) return "held";
  // The plan starts none that is in no part, and a person can put it in one. A project without parts has none to choose.
  if (r["held"] === "no part" && sorted) return "sort";
  return r["turn"] ? "ready" : "parked";
}

/** What keeps a request from starting on its own, though not when a person asks for it. Of a blocked one they are asked once more. */
const ON_A_PRESS = new Set<Req["held"]>(["failed", "put off", "blocked", "nothing to wait for"]);
/** Whether a person can have it started. One that waits or is in no part would only be refused. */
export const isStartable = ({ turn, held }: Pick<Req, "turn" | "held">) => turn !== undefined || ON_A_PRESS.has(held);
/** Whether something keeps it from being built that doesn't end when what it waits for is kept. */
export const isBarred = ({ held }: Pick<Req, "held">) => held === "no part" || held === "no steps";
/** Whether there is a "Build it" for a request that was agreed on. */
export const canBuild = (r: Req) => (r.standing === "ready" || r.standing === "parked") && isStartable(r);

/** Why an AI can't work: "Claude was signed out". */
export function cantWork(ai: Rec | undefined): string {
  const state = ai?.["state"];
  return `${ai?.label} ${state === "signed out" ? "was signed out" : state === "not here" ? "isn't on this computer" : "is at its limit"}`;
}

function nowOf(standing: Standing, steps: Step[], ai: Rec | undefined, trouble: unknown): string {
  // A build nobody hears from is not said to be doing anything.
  if (trouble) return "";
  if (standing === "paused") return `Paused: ${cantWork(ai)}`;
  if (standing === "queued") return "Waiting for its turn";
  if (standing !== "building") return "";
  const working = steps.find((s) => s.state === "working");
  return working ? (working.log.at(-1)?.said ?? working.label) : "Starting";
}

/** The reasons these pages know. A newer server can have another. */
const PLANLESS: Planless[] = ["not set up", "no plan", "older plan"];

/** The newest build first. One that has not begun comes last. */
const byStart = (a: Req, b: Req) => (b.runs[0]?.startedAt ?? "").localeCompare(a.runs[0]?.startedAt ?? "");

export function read(store: Pick<AppStore, "graph">, said: Said) {
  const g = store.graph as unknown as Records;
  const all = (kind: string) => [...g.nodesOfKind(kind)] as Rec[];
  const out = (id: string, edge: string) => [...g.out(id, edge)] as Rec[];
  const into = (id: string, edge: string) => [...g.in(id, edge)] as Rec[];

  const project = all("project")[0];
  const assistants = all("assistant").filter((a) => a["state"] !== "not here");
  const builder = project ? out(project.id, "builds-with")[0] : undefined;

  const runsOf = (request: string) => into(request, "run-of").map((run): Run => {
    const ai = out(run.id, "run-by")[0];
    const saves = into(run.id, "saved-by") as unknown as Run["saves"];
    return { ...(run as unknown as Run), ...(run["failed"] ? { state: "failed" as const } : {}), ...(ai ? { ai } : {}), saves };
  }).sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));

  const reviewsOf = (step: string) => into(step, "review-of").sort(byOrder)
    .map((v) => ({ ...v, problems: into(v.id, "raised-by").sort(byOrder) }) as unknown as Review);
  const stepOf = (s: Rec) =>
    ({ ...s, log: ((s["log"] as string[] | undefined) ?? []).map(lineOf), reviews: reviewsOf(s.id) }) as unknown as Step;

  const sorted = all("part").some((p) => !p["leftOut"]);
  const requests = all("request").sort(byOrder).map((r): Req => {
    const steps = into(r.id, "step-of").sort(byOrder).map(stepOf);
    // A build whose AI isn't recorded may be another one's than the project's, so it has no name and waits for none.
    const runs = runsOf(r.id), ai = runs[0] ? runs[0].ai : builder;
    const part = out(r.id, "about")[0], waitsFor = out(r.id, "after").filter((x) => x["stage"] !== "kept"), after = waitsFor[0];
    const standing = standingOf(r, { part, after, run: runs[0], ai, sorted }), finished = steps.filter((s) => s.state === "done").length;
    const working = steps.findIndex((s) => s.state === "working");
    return {
      ...(r as unknown as Req), standing, steps, runs, waitsFor, adds: out(r.id, "adds"), done: finishLines(r["done"]),
      ...(part ? { part } : {}), ...(after ? { after } : {}), ...(ai ? { ai } : {}),
      ...(standing === "ready" ? { rank: Number(r["turn"]) } : {}),
      // Steps aren't always built in their order, so the one it is on is the one that says so.
      at: working >= 0 ? working + 1 : Math.min(finished + 1, Math.max(steps.length, 1)),
      progress: standing === "trying" || standing === "kept" ? 1 : steps.length ? finished / steps.length : 0,
      now: nowOf(standing, steps, ai, r["trouble"]),
    };
  });
  const standing = (...of: Standing[]) => requests.filter((r) => of.includes(r.standing));

  const adding = requests.filter((r) => r.adds.length);
  const doesOf = (part: string) => into(part, "ability-of").sort(byOrder).map((a): Does => {
    const by = adding.filter((r) => r.adds.some((x) => x.id === a.id)), request = by.find((r) => r.standing !== "kept") ?? by[0];
    const state = request?.standing === "trying" ? "trying" : a["state"] as Does["state"];
    return { id: a.id, label: a.label, state, ...(request ? { request } : {}) };
  });
  const written = all("part").sort(byOrder).map((p): Part => {
    const does = doesOf(p.id);
    return { ...p, does, rules: into(p.id, "rule-of"), works: does.filter((d) => d.state === "works").length };
  });

  // The serious ones first, and the ones somebody said are fine last.
  const place = (f: Finding) => (f.state === "fine" ? 2 : f.weight === "serious" ? 0 : 1);
  const findings = all("finding").map((f): Finding => {
    const request = into(f.id, "fixes").find((r) => r["stage"] !== "kept");
    return { ...(f as unknown as Finding), where: out(f.id, "found-in"), ...(request ? { request } : {}) };
  }).sort((a, b) => place(a) - place(b));
  const code = all("code").sort(byOrder).map((c): CodeGroup => ({
    ...(c as unknown as CodeGroup), relies: out(c.id, "relies-on"), reliedOn: into(c.id, "relies-on"),
    findings: findings.filter((f) => f.state !== "fine" && f.where.some((w) => w.id === c.id)),
  }));

  const program = (r: Rec): Program => ({ ...(r as unknown as Program), started: into(r.id, "started-by").sort(byOrder).map(program) });
  const leftovers = all("leftover").sort(byOrder), sum = (of: Rec[], field: string) => of.reduce((n, r) => n + Number(r[field] ?? 0), 0);
  const running = all("running").sort(byOrder), memory = running.map((r) => r["memory"] as number | undefined);
  const programs = (of: Rec[]) => of.reduce((n, r) => n + Number(r["count"]), 0);
  const plan = builder && weekOf(builder, said.now);
  return {
    project, assistants, builder, requests, running,
    /** Every AI there is a record of, also one that is not on this computer. The one that builds comes first. */
    ais: all("assistant").sort((a, b) => Number(b.id === builder?.id) - Number(a.id === builder?.id)),
    /** An AI's plan this week, and what each project used of it when that is recorded. */
    weekOf: (ai: Rec) => weekOf(ai, said.now),
    splitOf: (ai: Rec) => splitOf(g, ai),
    /** What nothing else here started, each with what it started. */
    programs: running.filter((r) => !out(r.id, "started-by").length).map(program),
    leftovers,
    parts: written.filter((p) => !p.leftOut),
    /** With the ones somebody said the project doesn't have, which only correcting shows. */
    written,
    /** The builder's plan this week. Undefined when nobody recorded it, and then no page mentions it. */
    plan,
    /** The whole plan is used up, so no new build may start. */
    stopped: plan !== undefined && plan.used >= 1,
    pending: standing("sort", "question", "shape", "ready", "parked", "held", "waiting"),
    inFlight: standing("building", "paused", "queued").sort(byStart),
    trying: standing("trying").sort(byStart),
    kept: standing("kept").sort((a, b) => (b.keptOn ?? "").localeCompare(a.keptOn ?? "")),
    out: standing("out"),
    findings, code, checks: all("check").sort(byOrder),
    /** Nothing is known about the code. A gap beside groups of code is about the release checklist alone. */
    codeUnread: !code.length && said.gaps.some((gap) => gap.about === "code"),
    machine: {
      programs: programs(running),
      /** In GB, and only when every program's could be read: part of a sum reads as all of it. */
      memory: memory.every((m) => m !== undefined) ? memory.reduce((n, m) => n + m, 0) : undefined,
      ports: sum(running, "ports"),
      /** Copies of the project on disk, besides the main one. */
      copies: sum(leftovers, "copies"),
      behind: programs(running.filter((r) => r["state"] === "left behind")),
    },
    now: said.now, heardAt: said.heardAt, gaps: said.gaps,
    /** What could not be read at all, so an empty list is not said to be good news. */
    missing: (about: Said["gaps"][number]["about"]) => said.gaps.some((x) => x.about === about),
    /** Why there is no plan to show, when that won't pass by itself. The plan is `missing` then too. */
    planless: said.gaps.map((x) => x.why).find((why) => why !== undefined && PLANLESS.includes(why)),
    /** Records of a kind that were left out of the answer, on top of the ones here. */
    more: (kind: keyof Said["more"]) => said.more[kind] ?? 0,
    /** Whether this server can do it for this project now. A button for anything else is not drawn. */
    can: (name: AppActName) => said.can.includes(name),
  };
}
export type Shop = ReturnType<typeof read>;

export function useShop(context: Ctx): Shop {
  const { said } = useLive();
  useStoreTick(context.store);
  return read(context.store, said);
}
