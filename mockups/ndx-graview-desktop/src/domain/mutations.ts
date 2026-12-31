import { ActRefusal, bindSchema, nodeRef, z, type GraphReader } from "@graview/core";
import { schema, SKETCHED, STAGE } from "./schema.js";
import { found, recordsOf } from "./setup.js";
import { builderOf, openProject, stoppedBy, type Records } from "./usage.js";

const { defineMutation } = bindSchema(schema);

type Reader = GraphReader<{ id: string; kind: string } & Record<string, unknown>>;
const nameOf = (graph: unknown, id: string): string => {
  const node = (graph as Reader).getNode(id);
  return typeof node?.["label"] === "string" ? (node["label"] as string) : id;
};
type Ctx = { readonly graph: unknown; patchNode(id: string, fields: Record<string, unknown>): void };
const into = (ctx: Ctx, id: string, kind: string) => [...(ctx.graph as Reader).in(id, kind)];
const outOf = (ctx: Ctx, id: string, kind: string) => [...(ctx.graph as Reader).out(id, kind)];
const stepsOf = (ctx: Ctx, id: string) => into(ctx, id, "step-of").sort((a, b) => Number(a["order"]) - Number(b["order"]));
const abilities = (ctx: Ctx, id: string, state: string) => outOf(ctx, id, "adds").forEach((a) => ctx.patchNode(a.id, { state }));

/** Everything reviewers raised about a request, in any of its steps. */
const raisedIn = (ctx: Ctx, id: string) => stepsOf(ctx, id).flatMap((s) => into(ctx, s.id, "review-of").flatMap((v) => into(ctx, v.id, "raised-by")));

/** Everything that starts a build asks this first, so a weekly limit is not only a grey button. */
const mayBuild = (ctx: { graph: unknown }) => {
  const why = stoppedBy(ctx.graph as Records);
  if (why) throw new ActRefusal(why === "plan" ? "This week's plan is used up, so new builds wait until it starts again." : `${nameOf(ctx.graph, openProject(ctx.graph as Records).id)} reached its weekly limit, so new builds wait until the week starts again or you let it use more.`);
};

/** The steps of a request nobody has planned yet. */
const UNPLANNED = ["Make the change", "Fit it to the rest of the project"];
/**
 * Takes away everything a build wrote about itself. Written as primitives
 * because `removeNode` on two linked records takes their link away twice,
 * and the graph refuses the second.
 */
type Edge = { kind: string; from: string; to: string };
type Doing = { readonly graph: { getNode(id: string): unknown; allEdges(): Edge[] }; emit(p: unknown): void };
const forget = (ctx: Ctx & Doing, id: string, only?: (step: Record<string, unknown>) => boolean) => {
  const gone = [
    ...stepsOf(ctx, id).filter((s) => !only || only(s)).flatMap((s) => [s.id, ...into(ctx, s.id, "review-of").flatMap((r) => [r.id, ...into(ctx, r.id, "raised-by").map((p) => p.id)])]),
    ...(only ? [] : into(ctx, id, "run-of").flatMap((r) => [r.id, ...into(ctx, r.id, "saved-by").map((s) => s.id)])),
  ];
  const going = new Set(gone);
  for (const edge of ctx.graph.allEdges()) if (going.has(edge.from) || going.has(edge.to)) ctx.emit({ op: "remove-edge", edge });
  for (const x of gone) ctx.emit({ op: "remove-node", node: ctx.graph.getNode(x) });
};

/** Built from the start instead of put back: what was set aside goes, and so does what an earlier week used on it. */
const afresh = (ctx: Ctx & Doing, id: string) => {
  const was = (ctx.graph as unknown as Reader).getNode(id);
  if (was?.["stage"] !== "out") return false;
  forget(ctx, id);
  ctx.patchNode(id, { outWas: undefined, by: undefined, sentTo: undefined, reply: undefined, replySays: undefined, trouble: undefined, troubleWhy: undefined, ...(was["keptOn"] ? { keptOn: undefined, used: undefined, usedBefore: undefined } : {}) });
  return true;
};

/** One more step on something already built, which is then built again. */
type Making = Ctx & { freshId(hint: string, kind: string): string; addNode(n: Record<string, unknown>): void; addEdge(e: Record<string, unknown>): void };
const oneMore = (ctx: Making, id: string, label: string, note: string) => {
  const at = ctx.freshId(`${id}-tweak`, "step");
  ctx.addNode({ id: at, kind: "step", label, note, order: stepsOf(ctx, id).length, state: "working", stage: "looking", log: [] });
  ctx.addEdge({ kind: "step-of", from: at, to: id });
  ctx.patchNode(id, { stage: "building", turn: nextTurn(ctx.graph as never), testedHere: undefined });
};

/* ------------------------------------------------------------- asking */

export const ask = defineMutation("ask", {
  title: "Ask for a change",
  description: "Say what you want built or changed. It is kept as an idea until it is built.",
  creates: ["request", "ability", "part", "step", "run"],
  connects: ["about", "after", "adds", "ability-of", "step-of", "run-of", "run-by"],
  input: z.object({
    label: z.string().min(1).max(80),
    said: z.string().min(1),
    plain: z.string(),
    done: z.string(),
    part: nodeRef(["part"]).optional(),
    newPart: z.string().max(60).optional(),
    newPartOne: z.string().optional(),
    answer: z.string().optional(),
    adds: z.string().max(120).optional(),
    plan: z.array(z.string().max(80)).optional(),
    sketch: z.enum(SKETCHED).optional(),
    sketchSays: z.array(z.string().max(60)).optional(),
    build: z.boolean().optional(),
    /** The one thing still to settle, and what has to be kept before this can start. */
    question: z.string().optional(),
    after: nodeRef(["request"]).optional(),
  }),
  describe: (args) => `${args.build ? "Build" : "Save the idea"} “${args.label}”`,
  apply(ctx, args) {
    if (args.build) mayBuild(ctx);
    const graph = ctx.graph as unknown as Reader;
    const id = ctx.freshId(args.label, "request");
    let part = args.part;
    if (!part && args.newPart) {
      part = ctx.freshId(args.newPart, "part");
      ctx.addNode({ id: part, kind: "part", label: args.newPart, one: args.newPartOne ?? "", order: graph.nodesOfKind("part").length });
    }
    ctx.addNode({
      id, kind: "request", label: args.label, said: args.said, plain: args.plain, done: args.done, stage: args.build ? "building" : "ready",
      priority: "Medium", source: "You · just now", size: args.plan?.length ?? UNPLANNED.length, order: graph.nodesOfKind("request").length,
      ...(args.plan ? { plan: args.plan } : {}), ...(args.answer ? { answer: args.answer } : {}), ...(args.question ? { question: args.question } : {}), ...(args.sketch ? { sketch: args.sketch, sketchSays: args.sketchSays ?? [] } : {}), ...(args.build ? { turn: nextTurn(ctx.graph) } : {}),
    });
    if (part) ctx.addEdge({ kind: "about", from: id, to: part });
    if (args.after) ctx.addEdge({ kind: "after", from: id, to: args.after });
    if (part && args.adds) {
      const ability = ctx.freshId(args.adds, "ability");
      ctx.addNode({ id: ability, kind: "ability", label: args.adds, state: args.build ? "building" : "planned", order: 90 });
      ctx.addEdge({ kind: "ability-of", from: ability, to: part });
      ctx.addEdge({ kind: "adds", from: id, to: ability });
    }
    if (args.build) begin(ctx as never, id);
  },
});

/** The next turn in the line of builds. */
const nextTurn = (graph: unknown) => 1 + Math.max(0, ...[...(graph as Reader).nodesOfKind("request")].map((r) => Number(r["turn"] ?? 0)));

/** Its steps and a run, the first step working: what "Build now" writes. */
function begin(ctx: { freshId(from: string, kind: string): string; addNode(n: never): void; addEdge(e: never): void; graph: unknown }, id: string) {
  const plan = ((ctx.graph as Reader).getNode(id)?.["plan"] as string[] | undefined) ?? UNPLANNED;
  plan.forEach((label, order) => {
    const at = `${id}-s${order + 1}`;
    ctx.addNode({ id: at, kind: "step", label, order, log: [], ...(order === 0 ? { state: "working", stage: "looking" } : { state: "next" }) } as never);
    ctx.addEdge({ kind: "step-of", from: at, to: id } as never);
  });
  const run = `${id}-run`;
  ctx.addNode({ id: run, kind: "run", label: "Build", took: "just started", state: "working" } as never);
  ctx.addEdge({ kind: "run-of", from: run, to: id } as never);
  ctx.addEdge({ kind: "run-by", from: run, to: builderOf(ctx.graph as Records).id } as never);
}

export const agree = defineMutation("agree", {
  title: "Agree what it is",
  description: "Settle what a request means and how anybody will know it is done, so it can be built.",
  subject: { kinds: ["request"], arg: "id" },
  connects: ["about"],
  fromTheOtherEnd: "Agree a request for this part",
  writes: ["label", "said", "plain", "done", "answer", "question", "stage", "plan", "size", "sketch", "sketchSays"],
  sets: { stage: "ready" },
  input: z.object({
    id: nodeRef(["request"]), done: z.string().min(1), answer: z.string().min(1).optional(),
    label: z.string().min(1).max(80).optional(), said: z.string().min(1).optional(), plain: z.string().optional(), plan: z.array(z.string().max(80)).optional(),
    part: nodeRef(["part"]).optional(), sketch: z.enum(SKETCHED).optional(), sketchSays: z.array(z.string().max(60)).optional(),
  }),
  describe: (args, graph) => `Agree what “${args.label ?? nameOf(graph, args.id)}” is`,
  apply(ctx, { id, part, plan, ...said }) {
    afresh(ctx as never, id);
    ctx.patchNode(id, { ...said, ...(plan ? { plan, size: plan.length } : {}), stage: "ready", question: undefined });
    if (!part) return;
    for (const was of (ctx.graph as unknown as Reader).out(id, "about")) { if (was.id === part) return; ctx.removeEdge({ kind: "about", from: id, to: was.id }); }
    ctx.addEdge({ kind: "about", from: id, to: part });
  },
});

export const sortInto = defineMutation("sort-into", {
  title: "Choose its part",
  description: "Say which part of the product a request belongs to.",
  subject: { kinds: ["request"], arg: "id" },
  connects: ["about"],
  fromTheOtherEnd: "Put a request under this part",
  input: z.object({ id: nodeRef(["request"]), part: nodeRef(["part"]) }),
  describe: (args, graph) => `Put “${nameOf(graph, args.id)}” under ${nameOf(graph, args.part)}`,
  apply(ctx, args) {
    for (const part of (ctx.graph as unknown as Reader).out(args.id, "about")) ctx.removeEdge({ kind: "about", from: args.id, to: part.id });
    ctx.addEdge({ kind: "about", from: args.id, to: args.part });
  },
});

export const buildSooner = defineMutation("build-sooner", {
  title: "Build it sooner",
  description: "Move a request one place up the order things are built in.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["order"],
  input: z.object({ id: nodeRef(["request"]), before: nodeRef(["request"]) }),
  describe: (args, graph) => `Build “${nameOf(graph, args.id)}” before “${nameOf(graph, args.before)}”`,
  apply(ctx, args) {
    const graph = ctx.graph as unknown as Reader;
    const mine = Number(graph.getNode(args.id)?.["order"]);
    const theirs = Number(graph.getNode(args.before)?.["order"]);
    ctx.patchNode(args.id, { order: theirs });
    ctx.patchNode(args.before, { order: mine });
  },
});

/* ----------------------------------------------------------- building */

export const buildNow = defineMutation("build-now", {
  title: "Build now",
  description: "Start building a request. The project is saved first, so it can always be put back.",
  subject: { kinds: ["request"], arg: "id" },
  creates: ["step", "run"],
  connects: ["step-of", "run-of", "run-by"],
  writes: ["stage"],
  sets: { stage: "building" },
  input: z.object({ id: nodeRef(["request"]) }),
  describe: (args, graph) => `Build “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    mayBuild(ctx);
    const first = outOf(ctx as never, args.id, "after").find((r) => r["stage"] !== "kept");
    if (first) throw new ActRefusal(`It builds on “${nameOf(ctx.graph, first.id)}”, so that has to be kept first.`);
    // An act reads the graph as it was before it, so what `afresh` took away still shows in `stepsOf`.
    const again = afresh(ctx as never, args.id);
    ctx.patchNode(args.id, { stage: "building", turn: nextTurn(ctx.graph), from: undefined, reply: undefined, replySays: undefined });
    if (again || stepsOf(ctx as never, args.id).length === 0) begin(ctx as never, args.id);
    abilities(ctx as never, args.id, "building");
  },
});

export const noteProgress = defineMutation("note-progress", {
  title: "Say what it is doing",
  description: "The assistant writes down what it just did in the step it is on.",
  subject: { kinds: ["step"], arg: "id" },
  writes: ["log"],
  input: z.object({ id: nodeRef(["step"]), line: z.string().min(1) }),
  describe: (args) => args.line.replace(/^[\d:]+ [a-z ]+: /, ""),
  apply(ctx, args) {
    const log = ((ctx.graph as unknown as Reader).getNode(args.id)?.["log"] as string[] | undefined) ?? [];
    ctx.patchNode(args.id, { log: [...log, args.line] });
  },
});

export const startStage = defineMutation("start-stage", {
  title: "Go on to the next stage",
  description: "The assistant moves the step it is on to its next stage. The stages that need a reviewer start one: three at once for the change, one for the fix, and the other assistant for a second opinion.",
  subject: { kinds: ["step"], arg: "id" },
  creates: ["review"],
  connects: ["review-of", "review-by"],
  fromTheOtherEnd: "Give this assistant the next stage",
  writes: ["stage", "state"],
  input: z.object({ id: nodeRef(["step"]), stage: z.enum(STAGE), by: nodeRef(["assistant"]).optional() }),
  describe: (args, graph) => `“${nameOf(graph, args.id)}” is ${args.stage}`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { stage: args.stage });
    const before = into(ctx as never, args.id, "review-of").length;
    const start = (label: string, reads: string, order: number) => {
      const at = `${args.id}-v${before + order + 1}`;
      ctx.addNode({ id: at, kind: "review", label, reads, state: "reading", order: before + order } as never);
      ctx.addEdge({ kind: "review-of", from: at, to: args.id });
      if (args.by) ctx.addEdge({ kind: "review-by", from: at, to: args.by });
    };
    if (args.stage === "fixing") for (const r of into(ctx as never, args.id, "review-of")) for (const p of into(ctx as never, r.id, "raised-by")) if (p["state"] === "open") ctx.patchNode(p.id, { state: "fixing" });
    if (args.stage === "reviewing") [1, 2, 3].forEach((n, order) => start(`Reviewer ${n}`, "the change", order));
    if (args.stage === "checking") start("Check of the fix", "the fix", 0);
    if (args.stage === "second opinion") start("Second opinion", "everything", 0);
  },
});

export const finishReview = defineMutation("finish-review", {
  title: "Finish reading",
  description: "A reviewer has read the change. What it found is kept back until every reviewer is done, so none of them follows another.",
  subject: { kinds: ["review"], arg: "id" },
  writes: ["state", "seconds"],
  sets: { state: "finished" },
  input: z.object({ id: nodeRef(["review"]), seconds: z.number().int() }),
  describe: (args, graph) => `${nameOf(graph, args.id)} finished reading`,
  apply(ctx, args) { ctx.patchNode(args.id, { state: "finished", seconds: args.seconds }); },
});

export const raiseProblem = defineMutation("raise-problem", {
  title: "Raise a problem",
  description: "Write down what a reviewer found, so it is fixed or answered before the step is saved.",
  subject: { kinds: ["review"], arg: "id" },
  creates: ["problem"],
  connects: ["raised-by"],
  input: z.object({ id: nodeRef(["review"]), label: z.string().min(1).max(120), where: z.string() }),
  describe: (args) => `Raise “${args.label}”`,
  apply(ctx, args) {
    const order = into(ctx as never, args.id, "raised-by").length, at = `${args.id}-p${order + 1}`;
    ctx.addNode({ id: at, kind: "problem", label: args.label, where: args.where, state: "open", order } as never);
    ctx.addEdge({ kind: "raised-by", from: at, to: args.id });
  },
});

export const settleProblem = defineMutation("settle-problem", {
  title: "Say what became of it",
  description: "The assistant says whether a problem was fixed, is left for you, or was not a problem, and why.",
  subject: { kinds: ["problem"], arg: "id" },
  writes: ["state", "why"],
  input: z.object({ id: nodeRef(["problem"]), state: z.enum(["fixing", "fixed", "later", "not a problem"]), why: z.string().optional() }),
  describe: (args, graph) => `“${nameOf(graph, args.id)}”: ${args.state}`,
  apply(ctx, args) { ctx.patchNode(args.id, { state: args.state, ...(args.why ? { why: args.why } : {}) }); },
});

/** Pretended: a real build reports what it used as it goes. */
const PER_STEP = 0.004;
export const finishStep = defineMutation("finish-step", {
  title: "Finish the step it is on",
  description: "The assistant saves a step as its own change and starts the next. After the last one the result is ready to try.",
  subject: { kinds: ["request"], arg: "id" },
  creates: ["save"],
  connects: ["saved-by"],
  severs: ["overlaps"],
  writes: ["stage"],
  input: z.object({ id: nodeRef(["request"]), seconds: z.number().int().optional() }),
  describe: (args, graph) => `Finish a step of “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    const steps = stepsOf(ctx as never, args.id);
    const at = steps.findIndex((s) => s["state"] === "working");
    const run = into(ctx as never, args.id, "run-of")[0];
    if (at >= 0) {
      const { id, label } = steps[at]!;
      ctx.patchNode(id, { state: "done", stage: "saving", seconds: args.seconds ?? 40 });
      if (run) {
        const ref = [...id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(7, "0").slice(0, 7);
        ctx.addNode({ id: `s-${id}`, kind: "save", label: String(label), ref } as never);
        ctx.addEdge({ kind: "saved-by", from: `s-${id}`, to: run.id });
      }
    }
    const next = steps[at + 1], used = Number((ctx.graph as unknown as Reader).getNode(args.id)?.["used"] ?? 0) + PER_STEP;
    ctx.patchNode(args.id, { used });
    if (next) ctx.patchNode(next.id, { state: "working", stage: "looking" });
    else {
      // A teammate's change is still theirs to have decided on, now with this step in it.
      const sent = (ctx.graph as unknown as Reader).getNode(args.id)?.["from"] !== undefined;
      ctx.patchNode(args.id, { stage: sent ? "arrived" : "trying" });
      for (const x of outOf(ctx as never, args.id, "overlaps")) ctx.removeEdge({ kind: "overlaps", from: args.id, to: x.id as never });
      for (const p of raisedIn(ctx as never, args.id)) if (p["state"] === "fixing") ctx.patchNode(p.id, { state: "fixed", why: "Fixed when you asked for it." });
      const all = stepsOf(ctx as never, args.id).reduce((n, s) => n + Number(s["seconds"] ?? 0), 0), took = `${Math.floor(all / 60)}m ${all % 60}s`;
      for (const r of into(ctx as never, args.id, "run-of")) ctx.patchNode(r.id, { state: "finished", took });
    }
  },
});

export const stopBuild = defineMutation("stop-build", {
  title: "Stop building",
  description: "Stop a build and put the project back to the save point taken before it started. What was built so far is set aside, so the build can carry on.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "outWas"],
  input: z.object({ id: nodeRef(["request"]) }),
  describe: (args, graph) => `Stop “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    if ((ctx.graph as unknown as Reader).getNode(args.id)?.["from"]) { // back to what the teammate sent
      ctx.patchNode(args.id, { stage: "arrived" });
      return forget(ctx as never, args.id, (s) => s["state"] !== "done");
    }
    if ((ctx.graph as unknown as Reader).getNode(args.id)?.["stage"] !== "building") throw new ActRefusal("It is not being built.");
    ctx.patchNode(args.id, { stage: "out", outWas: "building" });
    abilities(ctx as never, args.id, "planned");
  },
});

/* ----------------------------------------------------- the decision */

export const keep = defineMutation("keep", {
  title: "Keep it",
  description: "Keep a result. What it adds becomes something the product does.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "keptOn"],
  sets: { stage: "kept" },
  input: z.object({ id: nodeRef(["request"]), on: z.string() }),
  describe: (args, graph) => `Keep “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { stage: "kept", keptOn: args.on });
    abilities(ctx as never, args.id, "works");
    const here = openProject(ctx.graph as unknown as Records);
    if (here.id && !here["firstKept"]) ctx.patchNode(here.id as never, { firstKept: args.on } as never);
  },
});

export const putBack = defineMutation("put-back", {
  title: "Undo it",
  description: "Put the project back exactly as it was before this was built. What was built is set aside, so it can be put back.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "outWas", "keptOn", "reply"],
  input: z.object({ id: nodeRef(["request"]) }),
  describe: (args, graph) => `Undo “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    const was = (ctx.graph as unknown as Reader).getNode(args.id), stage = String(was?.["stage"]);
    if (was?.["from"]) { // what is undone is the decision: it waits for another one
      ctx.patchNode(args.id, { stage: "arrived", keptOn: undefined, reply: undefined });
      return abilities(ctx as never, args.id, "planned");
    }
    if (!["trying", "kept"].includes(stage)) throw new ActRefusal("Only something that is built can be undone.");
    ctx.patchNode(args.id, { stage: "out", outWas: stage });
    abilities(ctx as never, args.id, "planned");
  },
});

export const bringBack = defineMutation("bring-back", {
  title: "Put it back",
  description: "Put back what was undone or stopped, exactly as it was. Nothing is built again, so it uses none of the plan.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "outWas"],
  input: z.object({ id: nodeRef(["request"]) }),
  describe: (args, graph) => `Put back “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    const was = (ctx.graph as unknown as Reader).getNode(args.id), stage = String(was?.["outWas"]);
    if (was?.["stage"] !== "out") throw new ActRefusal("It was not taken out.");
    if (stage === "building") mayBuild(ctx);
    ctx.patchNode(args.id, { stage, outWas: undefined, ...(stage === "building" ? { turn: nextTurn(ctx.graph) } : {}) });
    abilities(ctx as never, args.id, stage === "kept" ? "works" : "building");
  },
});

export const send = defineMutation("send", {
  title: "Send it to a teammate",
  description: "Let a teammate try something you kept, so it can become part of everybody's copy.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["sentTo"],
  input: z.object({ id: nodeRef(["request"]), to: z.string().min(1) }),
  describe: (args, graph) => `Send “${nameOf(graph, args.id)}” to ${args.to}`,
  apply(ctx, args) {
    const r = (ctx.graph as unknown as Reader).getNode(args.id);
    if (r?.["stage"] !== "kept" || r["by"] || r["from"]) throw new ActRefusal("Only something you kept can be sent.");
    ctx.patchNode(args.id, { sentTo: args.to });
  },
});

/* ------------------------------------------ what a teammate sent over */

/** A change somebody sent that has not been decided yet, or a refusal. */
const arrived = (ctx: Ctx, id: string) => {
  const r = (ctx.graph as Reader).getNode(id);
  if (r?.["stage"] !== "arrived") throw new ActRefusal("Only a change a teammate sent, and nobody decided on yet, can take this.");
  return r;
};

export const tryHere = defineMutation("try-here", {
  title: "Try it here",
  description: "Open a teammate's change in a separate copy and run the tests with it in. Nothing of theirs runs on this computer before that.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["testedHere"],
  input: z.object({ id: nodeRef(["request"]) }),
  describe: (args, graph) => `Try “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    arrived(ctx as never, args.id);
    if (outOf(ctx as never, args.id, "overlaps").length) throw new ActRefusal("It changes the same place as something of yours, so the two have to be fitted together first.");
    ctx.patchNode(args.id, { testedHere: true });
  },
});

export const add = defineMutation("add-it", {
  title: "Add it",
  description: "Make a teammate's change part of the project, for everybody.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "keptOn", "reply"],
  sets: { stage: "kept" },
  input: z.object({ id: nodeRef(["request"]), on: z.string() }),
  describe: (args, graph) => `Add “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    if (!arrived(ctx as never, args.id)["testedHere"]) throw new ActRefusal("It is tested with yours before it is added. Try it first.");
    ctx.patchNode(args.id, { stage: "kept", keptOn: args.on, reply: "added", replySays: undefined });
    abilities(ctx as never, args.id, "works");
  },
});

export const sendBack = defineMutation("send-back", {
  title: "Send it back for a change",
  description: "Send a teammate's change back to them, with what should be different.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "holder", "reply", "replySays", "testedHere"],
  sets: { stage: "ready" },
  input: z.object({ id: nodeRef(["request"]), says: z.string().min(1).max(200) }),
  describe: (args, graph) => `Send “${nameOf(graph, args.id)}” back`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { stage: "ready", holder: arrived(ctx as never, args.id)["from"], reply: "asked", replySays: args.says, testedHere: undefined } as never);
    forget(ctx as never, args.id);
  },
});

export const leaveOut = defineMutation("leave-out", {
  title: "Leave it out",
  description: "Decide against a teammate's change. They are told, and the idea stays in Pending work.",
  subject: { kinds: ["request"], arg: "id" },
  writes: ["stage", "reply", "replySays", "testedHere"],
  sets: { stage: "ready" },
  input: z.object({ id: nodeRef(["request"]), says: z.string().max(200).optional() }),
  describe: (args, graph) => `Leave out “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    arrived(ctx as never, args.id);
    ctx.patchNode(args.id, { stage: "ready", reply: "left out", replySays: args.says || undefined, testedHere: undefined });
    forget(ctx as never, args.id);
  },
});

export const fitIn = defineMutation("fit-in", {
  title: "Fit them together",
  description: "Have the assistant fit a teammate's change in with one of yours in the same place, in a separate copy.",
  subject: { kinds: ["request"], arg: "id" },
  creates: ["step"],
  connects: ["step-of"],
  writes: ["stage", "testedHere"],
  sets: { stage: "building" },
  input: z.object({ id: nodeRef(["request"]) }),
  describe: (args, graph) => `Fit “${nameOf(graph, args.id)}” in`,
  apply(ctx, args) {
    mayBuild(ctx);
    arrived(ctx as never, args.id);
    const [mine] = outOf(ctx as never, args.id, "overlaps");
    if (!mine) throw new ActRefusal("Nothing of yours is in the way.");
    oneMore(ctx as never, args.id, `Fit it in with “${String(mine["label"])}”`.slice(0, 80), "Both changes, in one place.");
  },
});

export const askTweak = defineMutation("ask-tweak", {
  title: "Ask for a tweak",
  description: "Reopen the same request with one more thing to do.",
  subject: { kinds: ["request"], arg: "id" },
  creates: ["step"],
  connects: ["step-of"],
  writes: ["stage", "trouble", "troubleWhy", "sentTo", "reply", "replySays", "testedHere"],
  sets: { stage: "building" },
  input: z.object({ id: nodeRef(["request"]), tweak: z.string().min(1).max(80), leftovers: z.boolean().optional().describe("The tweak is to fix what the reviews left for you.") }),
  describe: (args, graph) => `Tweak “${nameOf(graph, args.id)}”: ${args.tweak}`,
  apply(ctx, args) {
    mayBuild(ctx);
    oneMore(ctx as never, args.id, args.tweak, "The tweak you asked for.");
    if (args.leftovers) for (const p of raisedIn(ctx as never, args.id)) if (p["state"] === "later") ctx.patchNode(p.id, { state: "fixing" });
    ctx.patchNode(args.id, { trouble: undefined, troubleWhy: undefined, sentTo: undefined, reply: undefined, replySays: undefined });
    abilities(ctx as never, args.id, "building");
  },
});

/* ------------------------------------------------------------- health */

export const fixFinding = defineMutation("fix-finding", {
  title: "Fix this",
  description: "Start a build that fixes a finding.",
  subject: { kinds: ["finding"], arg: "id" },
  creates: ["request", "step", "run"],
  connects: ["fixes", "step-of", "run-of", "run-by"],
  writes: ["state"],
  sets: { state: "fixing" },
  input: z.object({ id: nodeRef(["finding"]) }),
  describe: (args, graph) => `Fix “${nameOf(graph, args.id)}”`,
  apply(ctx, args) {
    mayBuild(ctx);
    const graph = ctx.graph as unknown as Reader;
    const f = graph.getNode(args.id)!;
    ctx.patchNode(args.id, { state: "fixing" });
    // A fix the plan already holds is that request, started: never a second one for the same work.
    const planned = into(ctx as never, args.id, "fixes").find((r) => r["stage"] !== "kept");
    if (planned) {
      ctx.patchNode(planned.id, { stage: "building", turn: nextTurn(ctx.graph) });
      if (stepsOf(ctx as never, planned.id).length === 0) begin(ctx as never, planned.id);
      return;
    }
    const id = `fix-${args.id}`;
    ctx.addNode({
      id, kind: "request", label: String(f["fix"]), said: String(f["label"]), done: "The next analysis no longer finds it.", stage: "building",
      priority: "Medium", source: "n-dx · just now · from Project health", size: UNPLANNED.length, order: graph.nodesOfKind("request").length, turn: nextTurn(ctx.graph),
    });
    ctx.addEdge({ kind: "fixes", from: id, to: args.id });
    begin(ctx as never, id);
  },
});

export const markFine = defineMutation("mark-fine", {
  title: "This is fine",
  description: "Hide a finding and tell the analysis not to raise it again.",
  subject: { kinds: ["finding"], arg: "id" },
  writes: ["state"],
  sets: { state: "fine" },
  input: z.object({ id: nodeRef(["finding"]) }),
  describe: (args, graph) => `Mark “${nameOf(graph, args.id)}” as fine`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { state: "fine" });
  },
});

/* ------------------------------------------------------ this computer */

export const setAssistant = defineMutation("set-assistant", {
  title: "Change its connection",
  description: "Sign an assistant in, or note that it was signed out or reached its limit.",
  subject: { kinds: ["assistant"], arg: "id" },
  writes: ["state", "until"],
  input: z.object({ id: nodeRef(["assistant"]), state: z.enum(["connected", "signed out", "at its limit", "not here"]), until: z.string().optional() }),
  describe: (args, graph) => `${nameOf(graph, args.id)} is ${args.state}`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { state: args.state, until: args.until });
  },
});

/* ------------------------------------------------- the week's plan */

export const limitWeek = defineMutation("limit-week", {
  title: "Set its weekly limit",
  description: "The most of a week's plan this project may use. Leave the amount out for no limit.",
  subject: { kinds: ["project"], arg: "id" },
  writes: ["atMost", "more"],
  input: z.object({ id: nodeRef(["project"]), atMost: z.number().min(0.05).max(1).optional() }),
  describe: (args, graph) => (args.atMost === undefined ? `Let ${nameOf(graph, args.id)} use whatever is left` : `Let ${nameOf(graph, args.id)} use up to ${Math.round(args.atMost * 100)}% of a week`),
  apply(ctx, args) {
    ctx.patchNode(args.id, { atMost: args.atMost, more: undefined });
  },
});

export const allowMore = defineMutation("allow-more", {
  title: "Let it use more this week",
  description: "Raise a project's limit for this week only. Next week its own limit is back.",
  subject: { kinds: ["project"], arg: "id" },
  writes: ["more"],
  input: z.object({ id: nodeRef(["project"]), by: z.number().min(0.05).max(1) }),
  describe: (args, graph) => `Let ${nameOf(graph, args.id)} use ${Math.round(args.by * 100)}% more this week`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { more: Math.min(1, Number((ctx.graph as unknown as Reader).getNode(args.id)?.["more"] ?? 0) + args.by) });
  },
});

export const buildWith = defineMutation("build-with", {
  title: "Choose what builds it",
  description: "Choose the assistant that builds this project. A build that is stopped because its assistant cannot go on moves over too.",
  subject: { kinds: ["project"], arg: "id" },
  creates: ["use"],
  connects: ["builds-with", "run-by", "use-of", "use-by"],
  input: z.object({ id: nodeRef(["project"]), ai: nodeRef(["assistant"]) }),
  fromTheOtherEnd: "Build a project with this",
  describe: (args, graph) => `Build ${nameOf(graph, args.id)} with ${nameOf(graph, args.ai)}`,
  apply(ctx, args) {
    const graph = ctx.graph as unknown as Reader;
    for (const was of [...graph.out(args.id, "builds-with")]) ctx.removeEdge({ kind: "builds-with", from: args.id, to: was.id });
    ctx.addEdge({ kind: "builds-with", from: args.id, to: args.ai });
    const requests = [...graph.nodesOfKind("request")] as { id: string; label: string; stage?: unknown; used?: number; usedBefore?: number }[];
    for (const r of requests.filter((x) => x.stage === "building")) for (const run of into(ctx as never, r.id, "run-of")) {
      const by = outOf(ctx as never, run.id, "run-by")[0] as { id: string; state?: unknown } | undefined;
      if (!by || String(by.id) === String(args.ai) || by.state === "connected") continue;
      ctx.removeEdge({ kind: "run-by", from: run.id, to: by.id });
      ctx.addEdge({ kind: "run-by", from: run.id, to: args.ai });
      // What it used so far came out of the other plan, and stays there.
      const spent = (r.used ?? 0) - (r.usedBefore ?? 0);
      if (spent <= 0) continue;
      const use = ctx.freshId(`${r.id}-before`, "use");
      ctx.addNode({ id: use, kind: "use", label: `${r.label}, before it moved`.slice(0, 60), share: spent } as never);
      ctx.addEdge({ kind: "use-of", from: use, to: by.id });
      ctx.addEdge({ kind: "use-by", from: use, to: args.id });
      ctx.patchNode(r.id, { usedBefore: r.used });
    }
  },
});

export const cleanUp = defineMutation("clean-up", {
  title: "Clean it up",
  description: "Clean up one group of leftovers, once it has been previewed.",
  subject: { kinds: ["leftover"], arg: "id" },
  writes: ["state"],
  sets: { state: "cleaned" },
  input: z.object({ id: nodeRef(["leftover"]) }),
  describe: (args, graph) => `Clean up ${nameOf(graph, args.id)}`,
  apply(ctx, args) {
    ctx.patchNode(args.id, { state: "cleaned" });
    for (const r of into(ctx as never, args.id, "cleaned-with")) {
      if (r["state"] === "left behind" || r["state"] === "worth a look") {
        if (args.id === "old-hub") ctx.patchNode(r.id, { state: "fine", note: "Up to date · restarted just now", mark: undefined });
        else ctx.removeNode(r.id);
      }
    }
  },
});

export const analyzeAgain = defineMutation("analyze-again", {
  title: "Analyze again",
  description: "Read the code again, so what was kept since the last time is included.",
  subject: { kinds: ["project"], arg: "id" },
  writes: ["keptSinceAnalysis"],
  input: z.object({ id: nodeRef(["project"]) }),
  apply: (ctx, args) => { ctx.patchNode(args.id, { keptSinceAnalysis: 0 }); },
});

/* --------------------------------------------------------- first visit */

export const setUp = defineMutation("set-up", {
  title: "Set up a project",
  description: "Let n-dx work in a folder. It reads what is there and writes down what it found.",
  creates: ["project", "part", "ability", "rule", "code", "check", "running"],
  connects: ["builds-with", "lives-in", "ability-of", "rule-of", "relies-on", "started-by"],
  input: z.object({ found, ai: nodeRef(["assistant"]) }),
  describe: (args) => `Set up ${args.found.label}`,
  apply(ctx, args) {
    if (openProject(ctx.graph as unknown as Records).id) throw new ActRefusal("A project is already open in this window.");
    if ((ctx.graph as unknown as Reader).getNode(args.ai)?.["state"] !== "connected") throw new ActRefusal("Connect an AI first. It does the building.");
    const made = recordsOf(args.found, args.ai);
    for (const node of made.nodes) ctx.addNode(node as never);
    for (const edge of made.edges) ctx.addEdge(edge as never);
  },
});

export const confirmProject = defineMutation("confirm-project", {
  title: "Say it looks right",
  description: "Confirm that what n-dx understood about the project is right.",
  subject: { kinds: ["project"], arg: "id" },
  writes: ["checkedBy"],
  input: z.object({ id: nodeRef(["project"]), by: z.string().min(1) }),
  describe: (args, graph) => `Confirm what ${nameOf(graph, args.id)} is`,
  apply: (ctx, args) => { ctx.patchNode(args.id, { checkedBy: args.by }); },
});

const words = z.string().trim().min(1).max(300);
export const correctProject = defineMutation("correct-project", {
  title: "Correct what it is",
  description: "Change what n-dx wrote about the project: what it is, who uses it or where it runs.",
  subject: { kinds: ["project"], arg: "id" },
  writes: ["summary", "users", "runsOn"],
  input: z.object({ id: nodeRef(["project"]), summary: words.optional(), users: words.optional(), runsOn: words.optional() }),
  describe: (args, graph) => `Correct what ${nameOf(graph, args.id)} is`,
  apply: (ctx, { id, ...said }) => { ctx.patchNode(id, said); },
});

export const correctPart = defineMutation("correct-part", {
  title: "Correct a part",
  description: "Change the name of a part or what it is for, or say the project doesn't have it. No code changes.",
  subject: { kinds: ["part"], arg: "id" },
  writes: ["label", "one", "leftOut"],
  input: z.object({ id: nodeRef(["part"]), label: z.string().trim().min(1).max(60).optional(), one: words.optional(), leftOut: z.boolean().optional() }),
  describe: (args, graph) => (args.leftOut ? `Leave out “${nameOf(graph, args.id)}”` : `Correct “${args.label ?? nameOf(graph, args.id)}”`),
  apply: (ctx, { id, ...said }) => { ctx.patchNode(id, said); },
});

export const addPart = defineMutation("add-part", {
  title: "Add a missing part",
  description: "Write down a part of the project that n-dx did not find.",
  creates: ["part"],
  input: z.object({ label: z.string().trim().min(1).max(60), one: words }),
  describe: (args) => `Add the part “${args.label}”`,
  apply(ctx, args) { ctx.addNode({ id: ctx.freshId(args.label, "part"), kind: "part", ...args, order: (ctx.graph as unknown as Reader).nodesOfKind("part").length }); },
});

export const mutations = [
  setUp, confirmProject, correctProject, correctPart, addPart, send, tryHere, add, sendBack, leaveOut, fitIn, ask, agree, sortInto, buildSooner, buildNow, noteProgress, startStage, finishReview, raiseProblem, settleProblem, finishStep, stopBuild, keep, putBack, bringBack, askTweak,
  fixFinding, markFine, setAssistant, limitWeek, allowMore, buildWith, cleanUp, analyzeAgain,
];
