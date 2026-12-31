import { createSchema, defineNode, isoDate, z } from "@graview/core";

/*
 * WHAT n-dx KEEPS TRACK OF, IN THE WORDS A NEWCOMER READS.
 *
 * Each kind stands for one the real declaration already has
 * (packages/graview/n-dx.graview.json), so a page designed here can be built
 * there: part = area, ability = capability, rule = constraint,
 * request = change, step = task, run = run, save = commit,
 * code = zone. The rest (finding, check, assistant, process, leftover) are
 * what the desktop app adds. review and problem are the quick review's record
 * on a run: one per reviewer, and what each of them found.
 */

/** What a step goes through, in order. Every step goes through all of it and is saved on its own. */
export const STAGE = ["looking", "building", "reviewing", "fixing", "checking", "second opinion", "testing", "saving"] as const;
export type StageName = (typeof STAGE)[number];

export const project = defineNode("project", {
  description: "A folder on this computer that n-dx works in.",
  fields: z.object({
    label: z.string().min(1).max(60),
    summary: z.string(),
    users: z.string(),
    runsOn: z.string(),
    checkedBy: z.string().optional(),
    open: z.boolean(),
    /** The most of a week's plan it may use, 0 to 1. Without one it may use whatever is left. */
    atMost: z.number().min(0.05).max(1).optional(),
    /** Added to that for this week only. */
    more: z.number().min(0).max(1).optional(),
    keptSinceAnalysis: z.number().int().min(0),
    /** The day somebody first kept a result here. Until then the pages walk them through it. */
    firstKept: z.string().optional(),
    /** Who set it up, when that was somebody else: this is a teammate's copy of a shared project. */
    startedBy: z.string().optional(),
  }),
  edges: {
    "builds-with": { to: ["assistant"], cardinality: "one", description: "the assistant that builds it", inverse: "the projects it builds" },
  },
  plural: "Projects",
  display: { glance: ["summary", "users", "runsOn"] },
  label: (n) => n.label,
});

export const part = defineNode("part", {
  description: "A part of the product: what customers or the owner would call it.",
  fields: z.object({
    label: z.string().min(1).max(60),
    one: z.string(),
    order: z.number().int(),
    /** Somebody said the project doesn't have this. The code it was read from stays where it is. */
    leftOut: z.boolean().optional(),
  }),
  edges: {
    "lives-in": { to: ["code"], description: "the code it lives in", inverse: "the parts that live here" },
  },
  plural: "Parts of the product",
  noun: "part",
  label: (n) => n.label,
  describe: (n) => n.one,
});

export const ability = defineNode("ability", {
  description: "One thing the product does.",
  fields: z.object({
    label: z.string().min(1).max(120),
    state: z.enum(["works", "building", "planned"]),
    order: z.number().int(),
  }),
  edges: {
    "ability-of": { to: ["part"], cardinality: "one", description: "the part it belongs to", inverse: "what this part does" },
  },
  plural: "Things it does",
  noun: "ability",
  label: (n) => n.label,
});

export const rule = defineNode("rule", {
  description: "Something the product must always keep to.",
  fields: z.object({ label: z.string().min(1).max(120) }),
  edges: {
    "rule-of": { to: ["part"], cardinality: "one", description: "the part it holds", inverse: "rules it always keeps" },
  },
  fixed: { label: "read from the plan" },
  plural: "Rules",
  label: (n) => n.label,
});

/** The layouts a sketch of a request can use. The words in it are the request's own. */
export const SKETCHED = ["form", "checkout", "themes", "footer", "email", "sheet", "stamps", "untangle", "split", "tests", "marks", "choices", "hours", "list", "price", "notice", "stars", "speed", "page", "swap"] as const;
export type SketchKind = (typeof SKETCHED)[number];

export const request = defineNode("request", {
  description: "Something you asked for, from an idea to a kept change.",
  fields: z.object({
    label: z.string().min(1).max(80),
    said: z.string(),
    /** "arrived" is a teammate's finished change, sent over and not decided yet. */
    stage: z.enum(["idea", "ready", "building", "trying", "arrived", "kept", "out"]),
    /** What it was when it was undone or stopped. All of it is set aside whole, so it goes back as it was. */
    outWas: z.enum(["building", "trying", "kept"]).optional(),
    /** How anybody will know it is finished. Empty until it is agreed. */
    done: z.string(),
    plain: z.string().optional(),
    question: z.string().optional(),
    answer: z.string().optional(),
    priority: z.enum(["High", "Medium", "Low"]),
    source: z.string(),
    size: z.number().int().min(0),
    /** The steps it will be built in, each one piece of the request. */
    plan: z.array(z.string().max(80)).optional(),
    /** What it would look like: one of a few layouts, and the words in it. "+" marks what is new. */
    sketch: z.enum(SKETCHED).optional(),
    sketchSays: z.array(z.string().max(60)).optional(),
    order: z.number().int(),
    /** When its build was started, counted: the fourth one waits for a slot. */
    turn: z.number().int().optional(),
    /** Who has it: a teammate's name, or "You" when somebody saved it for you. */
    holder: z.string().optional(),
    /** Who saved it for you. */
    givenBy: z.string().optional(),
    /** Who kept it, when that was not you. Their builds, reviews and usage stay on their computer. */
    by: z.string().optional(),
    /** The teammate it was sent to. Until then a kept result is only in your copy. */
    sentTo: z.string().optional(),
    /** The teammate who sent it here. Building and reviewing it happened on their computer. */
    from: z.string().optional(),
    /** It was opened here in a separate copy, and the tests passed with it in. */
    testedHere: z.boolean().optional(),
    /** Something new it would let the AI run on this computer. */
    wouldRun: z.string().optional(),
    /** What the person it was sent to decided, and what they said with it. */
    reply: z.enum(["added", "asked", "left out"]).optional(),
    replySays: z.string().optional(),
    keptOn: isoDate.optional(),
    /** Share of the week's plan this used. */
    used: z.number().min(0).max(1).optional(),
    /** Of that, what came out of another assistant's plan before the build moved over. */
    usedBefore: z.number().min(0).max(1).optional(),
    address: z.string().optional(),
    trouble: z.string().optional(),
    troubleWhy: z.string().optional(),
  }),
  edges: {
    about: { to: ["part"], cardinality: "one", description: "the part it changes", inverse: "requests about this part" },
    after: { to: ["request"], description: "what has to be kept first", inverse: "what is waiting on this" },
    adds: { to: ["ability"], description: "what the product can do once it is kept", inverse: "the request that adds this" },
    overlaps: { to: ["request"], description: "another change in the same place", inverse: "a teammate's change in the same place" },
    fixes: { to: ["finding"], description: "the finding it fixes", inverse: "the request that fixes this" },
  },
  plural: "Requests",
  display: { glance: ["stage", "done", "priority"] },
  label: (n) => n.label,
});

export const step = defineNode("step", {
  description: "One piece of a request, built, reviewed, tested and saved on its own.",
  fields: z.object({
    label: z.string().min(1).max(80),
    state: z.enum(["next", "working", "done"]),
    /** How far it is. Empty until it starts. */
    stage: z.enum(STAGE).optional(),
    order: z.number().int(),
    note: z.string().optional(),
    seconds: z.number().int().optional(),
    /** Why the fix was undone, when it was. The work before it is kept. */
    undone: z.string().optional(),
    /** What the assistant did, newest last: "09:38:30 building: Raised the limit". */
    log: z.array(z.string()).optional(),
  }),
  edges: {
    "step-of": { to: ["request"], cardinality: "one", description: "the request it builds", inverse: "its steps" },
  },
  plural: "Steps",
  display: { glance: ["state", "stage", "seconds"] },
  label: (n) => n.label,
});

export const review = defineNode("review", {
  description: "One reviewer reading a step's change. A reviewer had no part in building it and does not see what the others say.",
  fields: z.object({
    label: z.string().min(1).max(40),
    reads: z.enum(["the change", "the fix", "everything"]),
    /** "failed" when it never answered. The others still count. */
    state: z.enum(["reading", "finished", "failed"]),
    seconds: z.number().int().optional(),
    order: z.number().int(),
  }),
  edges: {
    "review-of": { to: ["step"], cardinality: "one", description: "the step it read", inverse: "its reviews" },
    "review-by": { to: ["assistant"], cardinality: "one", description: "the assistant that read it", inverse: "what it reviewed" },
  },
  plural: "Reviews",
  label: (n) => n.label,
});

export const problem = defineNode("problem", {
  description: "Something a reviewer thinks is wrong with a change, and what became of it.",
  fields: z.object({
    label: z.string().min(1).max(120),
    where: z.string(),
    state: z.enum(["open", "fixing", "fixed", "later", "not a problem"]),
    /** Why it ended the way it did, in one sentence. */
    why: z.string().optional(),
    order: z.number().int(),
  }),
  edges: {
    "raised-by": { to: ["review"], cardinality: "one", description: "the reviewer that raised it", inverse: "what it raised" },
  },
  plural: "Problems raised in review",
  noun: "problem",
  label: (n) => n.label,
});

export const run = defineNode("run", {
  description: "One time an assistant worked on a request.",
  fields: z.object({
    label: z.string().min(1).max(80),
    took: z.string(),
    state: z.enum(["working", "waiting", "finished"]),
  }),
  edges: {
    "run-of": { to: ["request"], cardinality: "one", description: "the request it worked on", inverse: "its runs" },
    "run-by": { to: ["assistant"], cardinality: "one", description: "the assistant that did it", inverse: "what it worked on" },
  },
  plural: "Runs",
  label: (n) => n.label,
});

export const save = defineNode("save", {
  description: "A change written to the project's history.",
  fields: z.object({ label: z.string().min(1).max(80), ref: z.string() }),
  edges: {
    "saved-by": { to: ["run"], cardinality: "one", description: "the run that wrote it", inverse: "what it wrote" },
  },
  fixed: { label: "written by the build", ref: "written by the build" },
  plural: "Saved changes",
  noun: "saved change",
  label: (n) => n.label,
});

export const code = defineNode("code", {
  description: "A group of files that work together.",
  fields: z.object({
    label: z.string().min(1).max(60),
    one: z.string(),
    files: z.number().int().min(1),
    tier: z.enum(["seen", "underneath", "shared"]),
    order: z.number().int(),
  }),
  edges: {
    "relies-on": { to: ["code"], description: "what it relies on", inverse: "what relies on it" },
  },
  fixed: { label: "read from the code", one: "read from the code", files: "read from the code", tier: "read from the code", order: "read from the code" },
  plural: "Groups of code",
  noun: "group of code",
  label: (n) => n.label,
  describe: (n) => n.one,
});

export const finding = defineNode("finding", {
  description: "Something the analysis found worth fixing.",
  fields: z.object({
    label: z.string().min(1).max(120),
    why: z.string(),
    fix: z.string(),
    weight: z.enum(["serious", "worth a look"]),
    state: z.enum(["open", "fixing", "fine"]),
  }),
  edges: {
    "found-in": { to: ["code"], description: "where it was found", inverse: "what was found here" },
  },
  plural: "Findings",
  label: (n) => n.label,
  lifecycle: { field: "state", retired: ["fine"] },
});

export const check = defineNode("check", {
  description: "One thing the project should have before it is released.",
  fields: z.object({ label: z.string().min(1).max(80), inPlace: z.boolean(), order: z.number().int() }),
  fixed: { label: "read from the project", inPlace: "read from the project", order: "read from the project" },
  plural: "Release checklist",
  noun: "release check",
  label: (n) => n.label,
});

export const assistant = defineNode("assistant", {
  description: "An AI connected to n-dx.",
  fields: z.object({
    label: z.string().min(1).max(40),
    /** "not here" is one n-dx can work with that is not on this computer. */
    state: z.enum(["connected", "signed out", "at its limit", "not here"]),
    role: z.string(),
    until: z.string().optional(),
    /** When its plan's week began and when it starts again. The plan says; it is not always a Monday. */
    began: z.string(),
    resets: z.string(),
    /** Share of its current five-hour window that is left. */
    windowLeft: z.number().min(0).max(1),
  }),
  plural: "AI connections",
  display: { glance: ["state", "role", "resets"] },
  noun: "AI connection",
  label: (n) => n.label,
});

export const use = defineNode("use", {
  description: "What was used of an AI's weekly plan besides builds: reading a project, second opinions, or anything outside n-dx.",
  fields: z.object({
    label: z.string().min(1).max(60),
    /** Share of the week's plan, 0 to 1. */
    share: z.number().min(0).max(1),
  }),
  edges: {
    "use-of": { to: ["assistant"], cardinality: "one", description: "the assistant whose plan it came out of", inverse: "what was used of its plan" },
    "use-by": { to: ["project"], cardinality: "one", description: "the project it was for", inverse: "what it used besides builds" },
  },
  plural: "Plan usage",
  noun: "plan usage",
  label: (n) => n.label,
});

export const running = defineNode("running", {
  description: "Something n-dx started that is running on this computer.",
  fields: z.object({
    label: z.string().min(1).max(80),
    note: z.string(),
    state: z.enum(["fine", "idle", "worth a look", "left behind"]),
    count: z.number().int().min(1),
    memory: z.number().min(0),
    port: z.string().optional(),
    ports: z.number().int().min(0).optional(),
    since: z.string().optional(),
    mark: z.string().optional(),
    order: z.number().int(),
  }),
  edges: {
    "started-by": { to: ["running"], cardinality: "one", description: "what started it", inverse: "what it started" },
    "cleaned-with": { to: ["leftover"], cardinality: "one", description: "the cleanup that stops it", inverse: "what this stops" },
  },
  fixed: { label: "read from the computer", note: "read from the computer", state: "read from the computer", count: "read from the computer", memory: "read from the computer", port: "read from the computer", ports: "read from the computer", since: "read from the computer", mark: "read from the computer", order: "read from the computer" },
  plural: "Running now",
  display: { glance: ["note", "memory", "port"] },
  noun: "running program",
  label: (n) => n.label,
});

export const leftover = defineNode("leftover", {
  description: "Something that could be cleaned up on this computer.",
  fields: z.object({
    label: z.string().min(1).max(120),
    why: z.string(),
    does: z.string().optional(),
    frees: z.string().optional(),
    tier: z.enum(["safe", "your call", "left alone"]),
    state: z.enum(["there", "cleaned"]),
    count: z.number().int().optional(),
    copies: z.number().int().optional(),
    examples: z.array(z.string()).optional(),
    skipped: z.string().optional(),
    order: z.number().int(),
  }),
  plural: "Cleanup",
  display: { glance: ["tier", "does", "frees"] },
  noun: "cleanup",
  label: (n) => n.label,
  lifecycle: { field: "state", retired: ["cleaned"] },
});

export const schema = createSchema([
  project, part, ability, rule, request, step, review, problem, run, save, code, finding, check, assistant, use, running, leftover,
]);
export type Shop = typeof schema;
