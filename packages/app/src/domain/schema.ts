import { createSchema, defineNode, isoDate, z } from "@graview/core";

/*
 * WHAT n-dx KEEPS TRACK OF, IN THE WORDS A NEWCOMER READS.
 *
 * One kind for each in the contract's APP_KINDS: part = area, ability =
 * capability, rule = constraint, request = change, step = task, code = zone,
 * save = commit; review and problem are what the reviews of a run recorded.
 *
 * A field a real project may not be able to fill is optional, and the page
 * does without it. Labels have no upper length: they are the project's own
 * titles, and a page wraps them.
 */

/** What a step goes through, in order. A step has only the stages its build recorded. */
export const STAGE = ["looking", "building", "reviewing", "fixing", "checking", "second opinion", "testing", "saving"] as const;
export type StageName = (typeof STAGE)[number];

const label = z.string().min(1);
/** A share of a week's plan, 0 to 1. */
const share = z.number().min(0).max(1);
const order = z.number().int().optional();

export const project = defineNode("project", {
  description: "A folder on this computer that n-dx works in.",
  fields: z.object({
    label,
    summary: z.string().optional(),
    users: z.string().optional(),
    runsOn: z.string().optional(),
    /** The most of a week's plan it may use. Without one it may use whatever is left. */
    atMost: share.optional(),
    /** The project this window is about. */
    open: z.boolean().optional(),
    /** The day its first result was kept, counting the older ones an answer leaves out. */
    firstKept: isoDate.optional(),
    /** Its own app, when it has a command that starts it: the contract's TryIt. */
    tryIt: z.object({
      state: z.enum(["stopped", "starting", "running", "failed"]), url: z.string().optional(), said: z.string().optional(),
    }).optional(),
  }),
  edges: {
    "builds-with": {
      to: ["assistant"], cardinality: "one", description: "the assistant that builds it", inverse: "the projects it builds",
    },
  },
  plural: "Projects",
  display: { glance: ["summary", "users", "runsOn"], hide: ["tryIt"] },
  label: (n) => n.label,
});

export const part = defineNode("part", {
  description: "A part of the product: what customers or the owner would call it.",
  fields: z.object({
    label,
    one: z.string().optional(),
    order,
    /** Somebody said the project doesn't have this. The code it was read from stays where it is. */
    leftOut: z.boolean().optional(),
  }),
  edges: {
    "lives-in": { to: ["code"], description: "the code it lives in", inverse: "the parts that live here" },
  },
  plural: "Parts of the product",
  noun: "part",
  label: (n) => n.label,
  describe: (n) => n.one ?? "",
});

export const ability = defineNode("ability", {
  description: "One thing the product does.",
  fields: z.object({ label, state: z.enum(["works", "building", "planned"]), order }),
  edges: {
    "ability-of": { to: ["part"], cardinality: "one", description: "the part it belongs to", inverse: "what this part does" },
  },
  plural: "Things it does",
  noun: "ability",
  label: (n) => n.label,
});

export const rule = defineNode("rule", {
  description: "Something the product must always keep to.",
  fields: z.object({ label }),
  edges: {
    "rule-of": { to: ["part"], cardinality: "one", description: "the part it holds", inverse: "rules it always keeps" },
  },
  fixed: { label: "read from the plan" },
  plural: "Rules",
  label: (n) => n.label,
});

/** A line of what was agreed and who can say it is so: the contract's AgreedLine. */
const agreedLine = z.object({ said: z.string(), by: z.enum(["test", "you", "not yet"]), seen: z.boolean().optional() });

export const request = defineNode("request", {
  description: "Something you asked for, from an idea to a kept change.",
  fields: z.object({
    label,
    said: z.string().optional(),
    stage: z.enum(["idea", "ready", "building", "trying", "kept", "out"]),
    /** What it was when it was undone or stopped. All of it is set aside whole, so it goes back as it was. */
    outWas: z.enum(["building", "trying", "kept"]).optional(),
    /** How anybody will know it is finished: one text, a line for each. Empty until it is agreed. ui/model.ts splits it. */
    done: z.string().optional(),
    /** The same lines once it is built, with who can say each is so. */
    lines: z.array(agreedLine).optional(),
    plain: z.string().optional(),
    question: z.string().optional(),
    answer: z.string().optional(),
    priority: z.enum(["High", "Medium", "Low"]).optional(),
    /** How many steps it will take, when they are planned. */
    size: z.number().int().min(0).optional(),
    plan: z.array(z.string()).optional(),
    order,
    /** Its turn among the requests that would be started now, from 1. */
    turn: z.number().int().min(1).optional(),
    /** What keeps it from being started when it has no turn. "failed" is one that was put off because its build failed. */
    held: z.enum(["failed", "no steps", "no part", "put off", "blocked", "waits", "nothing to wait for"]).optional(),
    /** Who has it, when that is not the person at this computer. */
    holder: z.string().optional(),
    keptOn: isoDate.optional(),
    /** Where the kept change is, as the contract's WhereItIs says it. */
    where: z.enum(["here", "pushed", "unknown"]).optional(),
    /** What went wrong when it was last built. A request whose build failed is pending work again, with this on it. */
    trouble: z.string().optional(),
    troubleWhy: z.string().optional(),
    /**
     * Its build was stopped or failed, and what that had done is still in the folder and can be set aside. Not there when
     * it can't: the `trouble` of one that was stopped says then that the work is still in the folder.
     */
    stillInFolder: z.boolean().optional(),
    /** It is built, and what its last step made is not saved in the project yet. Carrying on does that. */
    notSaved: z.boolean().optional(),
    /** It went wrong so many times in a row that it won't be started again on its own. */
    stuck: z.boolean().optional(),
    /** Its trouble is only that another computer builds it, so nothing went wrong and nobody can do anything about it here. */
    elsewhere: z.boolean().optional(),
    /**
     * The person's own files that a build changed, or saved in the project. A copy of them as they were is kept until
     * `files-back` or `files-fine`.
     */
    filesKept: z.array(z.string()).optional(),
    /** Unsaved files that its last build, which did not finish, is about: the contract's ToSave. */
    toSave: z.object({
      files: z.array(z.object({ path: z.string(), fingerprint: z.string(), staged: z.string().optional() })),
      more: z.number().int().optional(), said: z.string().optional(),
    }).optional(),
  }),
  edges: {
    about: { to: ["part"], cardinality: "one", description: "the part it changes", inverse: "requests about this part" },
    after: { to: ["request"], description: "what has to be kept first", inverse: "what is waiting on this" },
    adds: { to: ["ability"], description: "what the product can do once it is kept", inverse: "the request that adds this" },
    fixes: { to: ["finding"], description: "the finding it fixes", inverse: "the request that fixes this" },
  },
  plural: "Requests",
  display: { glance: ["stage", "done", "priority"] },
  label: (n) => n.label,
});

export const step = defineNode("step", {
  description: "One piece of a request, built and saved on its own.",
  fields: z.object({
    label,
    state: z.enum(["next", "working", "done"]),
    /** How far it is. Empty until it starts. */
    stage: z.enum(STAGE).optional(),
    /** Every stage its newest build recorded, in STAGE's order. A build can skip some. */
    stages: z.array(z.enum(STAGE)).optional(),
    order,
    note: z.string().optional(),
    /** When its build began, while that is still going. */
    startedAt: z.string().optional(),
    /** How long its newest build took, once that has ended. */
    seconds: z.number().min(0).optional(),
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
    label,
    reads: z.enum(["the change", "the fix", "everything"]),
    /** "failed" when it never answered. The others still count. */
    state: z.enum(["reading", "finished", "failed"]),
    order,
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
    label,
    where: z.string().optional(),
    state: z.enum(["open", "fixing", "fixed", "later", "not a problem"]),
    /** Why it ended the way it did, in one sentence. */
    why: z.string().optional(),
    order,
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
    label,
    took: z.string().optional(),
    /** "finished" says only that it ended. ui/model.ts reads it together with `failed`. */
    state: z.enum(["working", "waiting", "finished"]),
    /** Its place in line across this computer, from 1, while it waits. */
    place: z.number().int().optional(),
    startedAt: z.string().optional(),
    seconds: z.number().min(0).optional(),
    /** It ended without doing its work. */
    failed: z.boolean().optional(),
  }),
  edges: {
    "run-of": { to: ["request"], cardinality: "one", description: "the request it worked on", inverse: "its runs" },
    "run-by": { to: ["assistant"], cardinality: "one", description: "the assistant that did it", inverse: "what it worked on" },
  },
  plural: "Runs",
  // Its own page may not call a build that failed finished. How long it took is said in words by `took`.
  display: { hide: ["seconds"], format: { state: (state) => (state === "finished" ? "ended" : String(state)) } },
  label: (n) => (n.failed ? `${n.label} that failed` : n.label),
});

export const save = defineNode("save", {
  description: "A change written to the project's history.",
  fields: z.object({ label, ref: z.string() }),
  edges: {
    "saved-by": { to: ["run"], cardinality: "one", description: "the run that wrote it", inverse: "what it wrote" },
  },
  fixed: { label: "written by the build", ref: "written by the build" },
  plural: "Saved changes",
  noun: "saved change",
  label: (n) => n.label,
});

const CODE = "read from the code";
export const code = defineNode("code", {
  description: "A group of files that work together.",
  fields: z.object({
    label,
    one: z.string().optional(),
    files: z.number().int().min(1),
    tier: z.enum(["seen", "underneath", "shared"]).optional(),
    order,
  }),
  edges: {
    "relies-on": { to: ["code"], description: "what it relies on", inverse: "what relies on it" },
  },
  fixed: { label: CODE, one: CODE, files: CODE, tier: CODE, order: CODE },
  plural: "Groups of code",
  noun: "group of code",
  label: (n) => n.label,
  describe: (n) => n.one ?? "",
});

export const finding = defineNode("finding", {
  description: "Something the analysis found worth fixing.",
  fields: z.object({
    label,
    why: z.string().optional(),
    fix: z.string().optional(),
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

const PROJECT = "read from the project";
export const check = defineNode("check", {
  description: "One thing the project should have before it is released.",
  fields: z.object({ label, inPlace: z.boolean(), order }),
  fixed: { label: PROJECT, inPlace: PROJECT, order: PROJECT },
  plural: "Release checklist",
  noun: "release check",
  label: (n) => n.label,
});

export const assistant = defineNode("assistant", {
  description: "An AI connected to n-dx.",
  fields: z.object({
    label,
    /** "not here" is one n-dx can work with that is not on this computer. */
    state: z.enum(["connected", "signed out", "at its limit", "not here"]),
    role: z.string().optional(),
    until: z.string().optional(),
    /** When its plan's week began and when it starts again, as the plan says. */
    began: z.string().optional(),
    resets: z.string().optional(),
    /** How much of that week's plan was used, by everything on it, and when the AI last said so. */
    used: share.optional(),
    usedAt: z.string().optional(),
    /** Share of its current five-hour window that is left. */
    windowLeft: share.optional(),
  }),
  plural: "AI connections",
  display: { glance: ["state", "role", "resets"] },
  noun: "AI connection",
  label: (n) => n.label,
});

export const use = defineNode("use", {
  description: "What one project used of an AI's weekly plan. Without a project, it was used outside n-dx.",
  fields: z.object({ label, share }),
  edges: {
    "use-of": {
      to: ["assistant"], cardinality: "one", description: "the assistant whose plan it came out of", inverse: "what was used of its plan",
    },
    "use-by": { to: ["project"], cardinality: "one", description: "the project it was for", inverse: "what it used" },
  },
  plural: "Plan usage",
  noun: "plan usage",
  label: (n) => n.label,
});

const COMPUTER = "read from the computer";
export const running = defineNode("running", {
  description: "Something n-dx started that is running on this computer.",
  fields: z.object({
    label,
    note: z.string().optional(),
    state: z.enum(["fine", "idle", "worth a look", "left behind"]),
    count: z.number().int().min(1),
    /** In GB, when it could be read. */
    memory: z.number().min(0).optional(),
    port: z.string().optional(),
    ports: z.number().int().min(0).optional(),
    since: z.string().optional(),
    mark: z.string().optional(),
    order,
  }),
  edges: {
    "started-by": { to: ["running"], cardinality: "one", description: "what started it", inverse: "what it started" },
  },
  fixed: {
    label: COMPUTER, note: COMPUTER, state: COMPUTER, count: COMPUTER, memory: COMPUTER,
    port: COMPUTER, ports: COMPUTER, since: COMPUTER, mark: COMPUTER, order: COMPUTER,
  },
  plural: "Running now",
  display: { glance: ["note", "memory", "port"] },
  noun: "running program",
  label: (n) => n.label,
});

export const leftover = defineNode("leftover", {
  description: "Something on this computer that a build left and nothing uses now.",
  fields: z.object({
    label,
    why: z.string().optional(),
    /** What a page that cleans up would go by. No page says it: whether a copy's work is anywhere else is not known. */
    tier: z.enum(["safe", "your call", "left alone"]),
    /** "there" is one that is still on the disk. */
    state: z.enum(["there"]).optional(),
    count: z.number().int().optional(),
    copies: z.number().int().optional(),
    examples: z.array(z.string()).optional(),
    order,
  }),
  fixed: {
    label: COMPUTER, why: COMPUTER, tier: COMPUTER, state: COMPUTER, count: COMPUTER, copies: COMPUTER, examples: COMPUTER, order: COMPUTER,
  },
  plural: "Left on this computer",
  // Find opens Graview's own page of one, which must not call a copy safe or anybody's call to delete either.
  display: { glance: ["why"], hide: ["tier", "state"] },
  noun: "leftover",
  label: (n) => n.label,
});

export const schema = createSchema([
  project, part, ability, rule, request, step, review, problem, run, save, code, finding, check, assistant, use, running, leftover,
]);
export type AppSchema = typeof schema;
