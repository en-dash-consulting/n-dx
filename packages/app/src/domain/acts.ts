import { ActRefusal, bindSchema, nodeRef, z } from "@graview/core";
import type { ToSave } from "../contract.js";
import { dayHere } from "./day.js";
import { schema } from "./schema.js";

/*
 * WHAT EACH ACT DOES TO THE RECORDS, for the fake server of the tests and
 * `pnpm dev` (tests/fake/server.ts). The built site has none of this: there an
 * act is sent to the project's own server (src/source/live.ts).
 *
 * One for each in the contract's AppActs that changes a record, under the same
 * name and with the same arguments. `read`, `try-it`, `stop-trying` and
 * `my-version-back` change none, so they are not here. An act writes down what the person decided and
 * nothing about what a build then does.
 */

const { defineMutation } = bindSchema(schema);

type Rec = { id: string; kind: string } & Record<string, unknown>;
interface Reader {
  getNode(id: string): Rec | undefined;
  nodesOfKind(kind: string): Iterable<Rec>;
  in(id: string, edge: string): Iterable<Rec>;
  out(id: string, edge: string): Iterable<Rec>;
}
interface Doing {
  readonly graph: unknown;
  readonly now?: string | undefined;
  patchNode(id: string, fields: Record<string, unknown>): void;
}

const graphOf = (graph: unknown) => graph as Reader;
const nodeOf = (ctx: Doing, id: string) => graphOf(ctx.graph).getNode(id);
const nameOf = (graph: unknown, id: string) => String(graphOf(graph).getNode(id)?.["label"] ?? id);
const quoted = (graph: unknown, id: string) => `“${nameOf(graph, id)}”`;
const nextOrder = (graph: unknown, kind: string) =>
  1 + Math.max(-1, ...[...graphOf(graph).nodesOfKind(kind)].map((n) => Number(n["order"] ?? 0)));

const text = z.string().trim().min(1);
const oneRequest = z.object({ id: nodeRef(["request"]) });
const onRequest = { kinds: ["request"], arg: "id" } as const;

/** Finish lines as a record holds them: one text, a line for each. */
const linesOf = (done: string[]) => done.join("\n");

/** What a request adds to the product is built, planned or working as the request is. */
const abilities = (ctx: Doing, id: string, state: "works" | "building" | "planned") => {
  for (const ability of graphOf(ctx.graph).out(id, "adds")) ctx.patchNode(ability.id, { state });
};

/** The stage a request is in, or a refusal that says why this act is not for it. */
const mustBe = (ctx: Doing, id: string, stages: readonly string[], why: string) => {
  const stage = String(nodeOf(ctx, id)?.["stage"]);
  if (!stages.includes(stage)) throw new ActRefusal(why);
  return stage;
};

/** What went wrong with its last build is over. Why stays while the person's own files wait, since it is about them. */
const over = (was: Rec | undefined) => ({ trouble: undefined, ...(was?.["filesKept"] ? {} : { troubleWhy: undefined }) });

/* ------------------------------------------------------------- asking */

const draft = z.object({
  label: text, plain: z.string(), done: z.array(text).min(1), plan: z.array(text), part: nodeRef(["part"]).optional(),
  fix: z.boolean().optional(), assumed: text.optional(),
});
const answered = z.object({ question: text.optional(), answer: text });

/** The longest name a request takes from what was typed, as the server has it. */
const NAME = 120;

const save = defineMutation("save", {
  title: "Save a request",
  description: "Keep what you asked for as a request, and start building it if you say so.",
  creates: ["request"],
  connects: ["about"],
  input: z.object({
    said: text, before: z.array(answered).optional(), question: text.optional(), answer: text.optional(),
    draft: draft.optional(), build: z.boolean().optional(),
  }),
  describe: (args) => `${args.build ? "Build" : "Save"} “${args.draft?.label ?? args.said}”`,
  apply(ctx, { said, question, answer, draft: drafted, build }) {
    const label = drafted?.label ?? said.slice(0, NAME), id = ctx.freshId(label, "request");
    ctx.addNode({
      id, kind: "request", label, said, stage: build ? "building" : drafted ? "ready" : "idea",
      order: nextOrder(ctx.graph, "request"), ...(answer ? { answer } : question ? { question } : {}),
      ...(drafted ? { plain: drafted.plain, done: linesOf(drafted.done), plan: drafted.plan, size: drafted.plan.length } : {}),
    });
    // What a fix repairs is for a person to say, so it waits to be sorted whatever part the draft named.
    if (drafted?.part && !drafted.fix) ctx.addEdge({ kind: "about", from: id, to: drafted.part });
  },
});

const agree = defineMutation("agree", {
  title: "Agree what it is",
  description: "Answer the open question about a request, or say how anybody will know it is finished.",
  subject: onRequest,
  writes: ["done", "answer", "question", "stage"],
  // Whether the question is still the open one is asked before this (tests/fake/asking.ts).
  input: oneRequest.extend({ done: z.array(text).min(1).optional(), question: text.optional(), answer: text.optional() }),
  describe: (args, graph) => `Agree what ${quoted(graph, args.id)} is`,
  apply(ctx, { id, done, answer }) {
    const was = nodeOf(ctx, id), known = done ? linesOf(done) : was?.["done"];
    ctx.patchNode(id, {
      ...(done ? { done: linesOf(done) } : {}),
      ...(answer ? { answer, question: undefined } : {}),
      ...(was?.["stage"] === "idea" && known ? { stage: "ready" } : {}),
    });
  },
});

const sortInto = defineMutation("sort-into", {
  title: "Choose its part",
  description: "Say which part of the product a request belongs to.",
  subject: onRequest,
  connects: ["about"],
  fromTheOtherEnd: "Put a request under this part",
  input: oneRequest.extend({ part: nodeRef(["part"]), fix: z.boolean().optional(), fixes: nodeRef(["ability", "rule"]).optional() }),
  describe: (args, graph) => `Put ${quoted(graph, args.id)} under ${nameOf(graph, args.part)}`,
  apply(ctx, args) {
    for (const part of graphOf(ctx.graph).out(args.id, "about")) ctx.removeEdge({ kind: "about", from: args.id, to: part.id });
    ctx.addEdge({ kind: "about", from: args.id, to: args.part });
  },
});

const buildSooner = defineMutation("build-sooner", {
  title: "Build it sooner",
  description: "Move a request one place up the order things are built in.",
  subject: onRequest,
  writes: ["order"],
  input: oneRequest,
  describe: (args, graph) => `Build ${quoted(graph, args.id)} sooner`,
  apply(ctx, { id }) {
    const line = [...graphOf(ctx.graph).nodesOfKind("request")].filter((r) => r["stage"] === "ready")
      .sort((a, b) => Number(a["order"] ?? 0) - Number(b["order"] ?? 0));
    const at = line.findIndex((r) => r.id === id), before = line[at - 1];
    if (!before) throw new ActRefusal(at === 0 ? "It is already first in line." : "It is not waiting to be built.");
    ctx.patchNode(id, { order: Number(before["order"] ?? 0) });
    ctx.patchNode(before.id, { order: Number(line[at]!["order"] ?? 0) });
  },
});

/* ----------------------------------------------------------- building */

const buildNow = defineMutation("build-now", {
  title: "Build now",
  description: "Start building a request.",
  subject: onRequest,
  writes: ["stage", "trouble", "troubleWhy"],
  sets: { stage: "building" },
  input: oneRequest.extend({ without: z.array(z.enum(["unsaved-work", "no-tests", "blocked"])).optional() }),
  describe: (args, graph) => `Build ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    mustBe(ctx, id, ["idea", "ready"], "Only something that is waiting can be built.");
    const first = [...graphOf(ctx.graph).out(id, "after")].find((r) => r["stage"] !== "kept");
    if (first) throw new ActRefusal(`It builds on ${quoted(ctx.graph, first.id)}, so that has to be kept first.`);
    ctx.patchNode(id, { stage: "building", ...over(nodeOf(ctx, id)) });
    abilities(ctx, id, "building");
  },
});

const stopBuild = defineMutation("stop-build", {
  title: "Stop building",
  description: "Stop a build and set what was built so far aside, so it can carry on.",
  subject: onRequest,
  writes: ["stage", "outWas", "trouble", "troubleWhy", "stillInFolder"],
  input: oneRequest,
  describe: (args, graph) => `Stop ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    const was = nodeOf(ctx, id), waits = was?.["stage"] === "ready" || was?.["stage"] === "idea";
    // One that failed is back in line and stays there. Only what it left in the folder is set aside.
    if (waits && was["stillInFolder"]) return ctx.patchNode(id, { stillInFolder: undefined });
    const stage = mustBe(ctx, id, ["building", "out"], "It is not being built.");
    if (stage === "out" && was?.["outWas"] !== "building") throw new ActRefusal("It is not being built.");
    // One that is stopped already only has what is still in the folder set aside.
    if (stage === "out" && !was?.["stillInFolder"]) return;
    ctx.patchNode(id, { stage: "out", outWas: "building", ...over(was), stillInFolder: undefined });
    abilities(ctx, id, "planned");
  },
});

const carryOn = defineMutation("carry-on", {
  title: "Carry on",
  description: "Carry on with a build that stopped. The finished steps stay, and the unfinished one starts again.",
  subject: onRequest,
  writes: ["stage", "outWas", "trouble", "troubleWhy", "notSaved"],
  sets: { stage: "building" },
  input: oneRequest,
  describe: (args, graph) => `Carry on with ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    // All that is left to do for one that is built is to save it.
    if (nodeOf(ctx, id)?.["notSaved"]) return ctx.patchNode(id, { notSaved: undefined, ...over(nodeOf(ctx, id)) });
    const stage = mustBe(ctx, id, ["building", "out"], "It was not being built.");
    if (stage === "out" && nodeOf(ctx, id)?.["outWas"] !== "building") throw new ActRefusal("It was already built. You can put it back.");
    ctx.patchNode(id, { stage: "building", outWas: undefined, ...over(nodeOf(ctx, id)) });
    abilities(ctx, id, "building");
  },
});

/** Settles what a build did to the person's own files. Why goes with them, since it is about them. Other trouble stays. */
const settleFiles = (ctx: Doing, id: string) => {
  mustBe(ctx, id, ["idea", "ready", "trying", "kept", "out"], "You can settle this when the build has ended.");
  if (!nodeOf(ctx, id)?.["filesKept"]) throw new ActRefusal("n-dx has no copy of files of yours from this build anymore.");
  ctx.patchNode(id, { filesKept: undefined, troubleWhy: undefined });
};

const filesBack = defineMutation("files-back", {
  title: "Put your own files back",
  description: "Put your own files that a build changed back as they were.",
  subject: onRequest,
  writes: ["filesKept", "troubleWhy"],
  input: oneRequest,
  describe: (args, graph) => `Put back your own files that ${quoted(graph, args.id)} changed`,
  apply: (ctx, { id }) => settleFiles(ctx, id),
});

const filesFine = defineMutation("files-fine", {
  title: "Your own files are fine",
  description: "Leave your own files as the build changed them, and let go of the copy.",
  subject: onRequest,
  writes: ["filesKept", "troubleWhy"],
  input: oneRequest,
  describe: (args, graph) => `Leave your own files as ${quoted(graph, args.id)} changed them`,
  apply: (ctx, { id }) => settleFiles(ctx, id),
});

const oneFile = z.object({ path: text, fingerprint: text });
const saveFiles = defineMutation("save-files", {
  title: "Save files in the project",
  description: "Save files you added in the project's history, as they are, and nothing else.",
  subject: onRequest,
  writes: ["toSave"],
  input: oneRequest.extend({ files: z.array(oneFile.extend({ staged: text.optional() })).min(1) }),
  describe: (args) => `Save ${args.files.map(({ path }) => path).join(", ")}`,
  apply(ctx, { id, files }) {
    const was = nodeOf(ctx, id)?.["toSave"] as ToSave | undefined, saved = new Set(files.map(({ path }) => path));
    const left = was?.files.filter(({ path }) => !saved.has(path)) ?? [];
    ctx.patchNode(id, { toSave: was && left.length ? { ...was, files: left } : undefined });
  },
});

/* ------------------------------------------------------- the decision */

const tick = defineMutation("tick", {
  title: "Tick a line",
  description: "Say a line of what was agreed is so, or take that back.",
  subject: onRequest,
  writes: ["lines"],
  input: oneRequest.extend({ line: z.number().int().min(0), seen: z.boolean() }),
  describe: (args, graph) => `${args.seen ? "Tick" : "Untick"} a line of ${quoted(graph, args.id)}`,
  apply(ctx, { id, line, seen }) {
    const lines = (nodeOf(ctx, id)?.["lines"] ?? []) as { said: string; by: string }[];
    if (!lines[line]) throw new ActRefusal("That line is not there any more.");
    ctx.patchNode(id, { lines: lines.map((was, i) => (i === line ? { ...was, seen } : was)) });
  },
});

const keep = defineMutation("keep", {
  title: "Keep it",
  description: "Keep a result. What it adds becomes something the product does.",
  subject: onRequest,
  writes: ["stage", "keptOn"],
  sets: { stage: "kept" },
  input: oneRequest,
  describe: (args, graph) => `Keep ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    mustBe(ctx, id, ["trying"], "Only a finished result can be kept.");
    ctx.patchNode(id, { stage: "kept", ...(ctx.now ? { keptOn: dayHere(ctx.now) } : {}) });
    abilities(ctx, id, "works");
  },
});

const putBack = defineMutation("put-back", {
  title: "Undo it",
  description: "Take a result or a kept change out. It is set aside, so it can come back.",
  subject: onRequest,
  writes: ["stage", "outWas"],
  input: oneRequest,
  describe: (args, graph) => `Undo ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    const stage = mustBe(ctx, id, ["trying", "kept"], "Only something that is built can be undone.");
    ctx.patchNode(id, { stage: "out", outWas: stage });
    abilities(ctx, id, "planned");
  },
});

const bringBack = defineMutation("bring-back", {
  title: "Put it back",
  description: "Put back what was undone or stopped, exactly as it was.",
  subject: onRequest,
  writes: ["stage", "outWas"],
  input: oneRequest,
  describe: (args, graph) => `Put back ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    mustBe(ctx, id, ["out"], "It was not taken out.");
    const stage = nodeOf(ctx, id)?.["outWas"];
    if (!stage) throw new ActRefusal("What it was before is not recorded.");
    ctx.patchNode(id, { stage, outWas: undefined });
    abilities(ctx, id, stage === "kept" ? "works" : "building");
  },
});

const askTweak = defineMutation("ask-tweak", {
  title: "Ask for a tweak",
  description: "Reopen the same request with one more thing to do.",
  subject: onRequest,
  creates: ["step"],
  connects: ["step-of"],
  writes: ["stage"],
  sets: { stage: "building" },
  input: oneRequest.extend({ said: text }),
  describe: (args, graph) => `Tweak ${quoted(graph, args.id)}: ${args.said}`,
  apply(ctx, { id, said }) {
    mustBe(ctx, id, ["trying", "kept"], "Only something that is built can be tweaked.");
    const step = ctx.freshId(`${id}-tweak`, "step"), order = [...graphOf(ctx.graph).in(id, "step-of")].length;
    ctx.addNode({ id: step, kind: "step", label: said, state: "next", order });
    ctx.addEdge({ kind: "step-of", from: step, to: id });
    ctx.patchNode(id, { stage: "building" });
    abilities(ctx, id, "building");
  },
});

/* ------------------------------------------------------------- health */

const oneFinding = z.object({ id: nodeRef(["finding"]) });

const fixFinding = defineMutation("fix-finding", {
  title: "Fix this",
  description: "Start a build that fixes a finding.",
  subject: { kinds: ["finding"], arg: "id" },
  creates: ["request"],
  connects: ["fixes"],
  writes: ["state"],
  sets: { state: "fixing" },
  input: oneFinding,
  describe: (args, graph) => `Fix ${quoted(graph, args.id)}`,
  apply(ctx, { id }) {
    ctx.patchNode(id, { state: "fixing" });
    // A fix the plan already holds is that request, started: never a second one for the same work.
    const planned = [...graphOf(ctx.graph).in(id, "fixes")].find((r) => r["stage"] !== "kept");
    if (planned) return ctx.patchNode(planned.id, { stage: "building", outWas: undefined });
    const found = nodeOf(ctx, id), label = String(found?.["label"]), request = ctx.freshId(`fix-${id}`, "request");
    ctx.addNode({
      id: request, kind: "request", label: String(found?.["fix"] ?? label), said: label, stage: "building",
      order: nextOrder(ctx.graph, "request"),
    });
    ctx.addEdge({ kind: "fixes", from: request, to: id });
  },
});

const markFine = defineMutation("mark-fine", {
  title: "This is fine",
  description: "Hide a finding, so it is not raised again.",
  subject: { kinds: ["finding"], arg: "id" },
  writes: ["state"],
  sets: { state: "fine" },
  input: oneFinding,
  describe: (args, graph) => `Mark ${quoted(graph, args.id)} as fine`,
  apply: (ctx, { id }) => { ctx.patchNode(id, { state: "fine" }); },
});

/* -------------------------------------------- the project and its parts */

/** The answer is about one project, so the acts about it do not name it. */
const theProject = (ctx: Doing) => {
  const [project] = graphOf(ctx.graph).nodesOfKind("project");
  if (!project) throw new ActRefusal("No project is open.");
  return project.id;
};

const limitWeek = defineMutation("limit-week", {
  title: "Set its weekly limit",
  description: "The most of a week's plan this project may use, or no limit.",
  input: z.object({ most: z.number().min(0).max(1).nullable() }),
  describe: ({ most }) =>
    (most === null ? "Let the project use whatever is left" : `Let the project use up to ${Math.round(most * 100)}% of a week`),
  apply: (ctx, { most }) => { ctx.patchNode(theProject(ctx), { atMost: most ?? undefined }); },
});

const correctProject = defineMutation("correct-project", {
  title: "Correct what it is",
  description: "Change what is written about the project: what it is, who uses it or where it runs.",
  input: z.object({ field: z.enum(["summary", "users", "runsOn"]), said: text }),
  describe: () => "Correct what the project is",
  apply: (ctx, { field, said }) => { ctx.patchNode(theProject(ctx), { [field]: said }); },
});

const correctPart = defineMutation("correct-part", {
  title: "Correct a part",
  description: "Change the name of a part or what it is for, or say the project doesn't have it. No code changes.",
  subject: { kinds: ["part"], arg: "id" },
  writes: ["label", "one", "leftOut"],
  input: z.object({ id: nodeRef(["part"]), label: text.optional(), one: text.optional(), leftOut: z.boolean().optional() }),
  describe: (args, graph) => `${args.leftOut ? "Leave out" : "Correct"} ${quoted(graph, args.id)}`,
  apply: (ctx, { id, ...said }) => { ctx.patchNode(id, said); },
});

const addPart = defineMutation("add-part", {
  title: "Add a missing part",
  description: "Write down a part of the project that was not found.",
  creates: ["part"],
  input: z.object({ label: text, one: text }),
  describe: (args) => `Add the part “${args.label}”`,
  apply(ctx, args) {
    ctx.addNode({ id: ctx.freshId(args.label, "part"), kind: "part", ...args, order: nextOrder(ctx.graph, "part") });
  },
});

export const acts = [
  save, agree, sortInto, buildSooner, buildNow, stopBuild, carryOn, filesBack, filesFine, saveFiles, tick, keep, putBack,
  bringBack, askTweak, fixFinding, markFine, limitWeek, correctProject, correctPart, addPart,
];
