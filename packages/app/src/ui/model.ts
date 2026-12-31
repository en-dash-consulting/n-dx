import { useStoreTick, type PageContext } from "@graview/pages";
import { useContext } from "react";
import type { AppActName, AppActs } from "../contract.js";
import type { AppStore } from "../domain/app.js";
import type { AppSchema, StageName } from "../domain/schema.js";
import { stoppedBy, weekOf, type Rec, type Records } from "../domain/usage.js";
import { AnswerContext, YOU, type Said } from "../source/store.js";

/*
 * THE GRAPH, IN THE WORDS THE PAGES USE. Every page reads the project through
 * this and none reads the store itself, so a sentence said in two places is
 * the same sentence. A field the records lack is undefined here, and the page
 * does without it.
 */
export type Ctx = PageContext<AppSchema>;

export type Standing =
  | "sort" | "question" | "shape" | "ready" | "held" | "waiting"
  | "building" | "paused" | "queued" | "trying" | "kept"
  /** Undone or stopped, and set aside whole. */
  | "out";
export interface Line { at: string; stage: string; said: string }
export interface Step {
  id: string; label: string; state: "next" | "working" | "done"; stage?: StageName; seconds?: number; undone?: string; log: Line[];
}
export interface Req {
  id: string; label: string; stage: string; standing: Standing;
  done: string[]; question?: string; trouble?: string; troubleWhy?: string; size?: number; keptOn?: string; used?: number; holder?: string;
  part?: Rec; after?: Rec; adds: Rec[];
  /** Its place in the order things are built, from 1. */
  rank?: number;
  steps: Step[];
  /** The step it is on, from 1. */
  at: number;
  /** Finished steps out of all of them: the only progress that is recorded. */
  progress: number;
  /** The assistant that builds it, when that is known. */
  ai?: Rec;
  /** What it is doing, in one line. */
  now: string;
}

/** What a line in the log says: "09:38:30 building: Raised the limit". */
const lineOf = (raw: string): Line => {
  const [, at = "", stage = "", said = raw] = /^([\d:]+) ([a-z ]+): (.*)$/.exec(raw) ?? [];
  return { at, stage, said };
};
const byOrder = (a: Rec, b: Rec) => Number(a["order"] ?? 0) - Number(b["order"] ?? 0);

/** Where a request stands, from its own fields and what it is linked to. */
function standingOf(r: Rec, part: Rec | undefined, after: Rec | undefined, run: Rec | undefined, ai: Rec | undefined): Standing {
  const stage = String(r["stage"]);
  if (stage === "building") return run?.["state"] === "waiting" ? "queued" : ai && ai["state"] !== "connected" ? "paused" : "building";
  if (stage === "trying" || stage === "kept" || stage === "out") return stage;
  if (r["question"]) return "question";
  if (stage === "idea") return part ? "shape" : "sort";
  if (after) return "waiting";
  return r["holder"] ? "held" : "ready";
}

function nowOf(standing: Standing, steps: Step[], ai: Rec | undefined): string {
  if (standing === "paused") {
    const state = ai?.["state"];
    const why = state === "signed out" ? "was signed out" : state === "not here" ? "isn't on this computer" : "is at its limit";
    return `Paused: ${ai?.label} ${why}`;
  }
  if (standing === "queued") return "Waiting for its turn";
  if (standing !== "building") return "";
  const working = steps.find((s) => s.state === "working");
  return working ? (working.log.at(-1)?.said ?? working.label) : "Starting";
}

export function read(store: Pick<AppStore, "graph">, said: Said) {
  const g = store.graph as unknown as Records;
  const all = (kind: string) => [...g.nodesOfKind(kind)] as Rec[];
  const out = (id: string, edge: string) => [...g.out(id, edge)] as Rec[];
  const into = (id: string, edge: string) => [...g.in(id, edge)] as Rec[];

  const project = all("project")[0];
  const assistants = all("assistant").filter((a) => a["state"] !== "not here");
  const builder = project ? out(project.id, "builds-with")[0] : undefined;

  let rank = 0;
  const requests = all("request").sort(byOrder).map((r): Req => {
    const steps = into(r.id, "step-of").sort(byOrder)
      .map((s) => ({ ...s, log: ((s["log"] as string[] | undefined) ?? []).map(lineOf) }) as unknown as Step);
    const run = into(r.id, "run-of").at(-1), ai = (run && out(run.id, "run-by")[0]) ?? builder;
    const part = out(r.id, "about")[0], after = out(r.id, "after").find((x) => x["stage"] !== "kept");
    const standing = standingOf(r, part, after, run, ai), finished = steps.filter((s) => s.state === "done").length;
    return {
      ...(r as unknown as Req), standing, steps, adds: out(r.id, "adds"), done: (r["done"] as string[] | undefined) ?? [],
      ...(part ? { part } : {}), ...(after ? { after } : {}), ...(ai ? { ai } : {}), ...(standing === "ready" ? { rank: ++rank } : {}),
      at: Math.min(finished + 1, Math.max(steps.length, 1)),
      progress: standing === "trying" || standing === "kept" ? 1 : steps.length ? finished / steps.length : 0,
      now: nowOf(standing, steps, ai),
    };
  });
  const standing = (...of: Standing[]) => requests.filter((r) => of.includes(r.standing));

  const running = all("running").sort(byOrder), memory = running.map((r) => r["memory"] as number | undefined);
  const programs = (of: Rec[]) => of.reduce((n, r) => n + Number(r["count"]), 0);
  const plan = builder && weekOf(g, builder);
  return {
    project, assistants, builder, requests, running,
    /** The builder's plan this week. Undefined when nobody recorded it, and then no page mentions it. */
    plan,
    /** Why no new build may start, if none may. */
    stopped: stoppedBy(plan, project),
    pending: standing("sort", "question", "shape", "ready", "held", "waiting"),
    inFlight: standing("building", "paused", "queued"),
    trying: standing("trying"),
    kept: standing("kept").sort((a, b) => (b.keptOn ?? "").localeCompare(a.keptOn ?? "")),
    findings: all("finding"),
    code: all("code").sort(byOrder),
    machine: {
      programs: programs(running),
      /** In GB, and only when every program's could be read: part of a sum reads as all of it. */
      memory: memory.every((m) => m !== undefined) ? memory.reduce((n, m) => n + m, 0) : undefined,
      behind: programs(running.filter((r) => r["state"] === "left behind")),
    },
    now: said.now, gaps: said.gaps,
    /** What could not be read at all, so an empty list is not said to be good news. */
    missing: (about: Said["gaps"][number]["about"]) => said.gaps.some((x) => x.about === about),
    /** Records of a kind that were left out of the answer, on top of the ones here. */
    more: (kind: keyof Said["more"]) => said.more[kind] ?? 0,
    /** Whether this server can do it for this project now. A button for anything else is not drawn. */
    can: (name: AppActName) => said.can.includes(name),
  };
}
export type Shop = ReturnType<typeof read>;

export function useShop(context: Ctx): Shop {
  const said = useContext(AnswerContext);
  useStoreTick(context.store);
  return read(context.store, said);
}

/** Does one act as the person at this computer. Answers why not when it is refused, and nothing when it was done. */
export function act<Name extends AppActName>(store: Ctx["store"], name: Name, args: AppActs[Name]): string | undefined {
  try {
    store.apply({ name, args: args as Record<string, unknown> }, { author: YOU });
    return undefined;
  } catch (refused) {
    if (refused instanceof Error && ["PermissionDeniedError", "ActRefusal"].includes(refused.name)) return refused.message;
    throw refused;
  }
}
