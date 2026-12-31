/**
 * A project's server composes the desktop pages' records
 * (packages/web/src/server/app/) and the pages declare what they read
 * (packages/app/src/domain/schema.ts). Neither package imports the other, and
 * the contract between them types a record's own fields as unknown, so a field
 * renamed, retyped or added on one side is seen by neither typecheck.
 *
 * This holds an answer made by the server's own composers to the pages' own
 * declarations, strictly. The plan and the builds in it are invented and fill
 * every field the composers can send; a last test fails when a new field is
 * not in it.
 */
import { describe, expect, it } from "vitest";
import { schema } from "../../packages/app/src/domain/schema.ts";
import { runFactsOf } from "../../packages/web/src/server/app/run-facts.ts";
import { readLog } from "../../packages/web/src/server/app/run-log.ts";
import { composePlan, composeWork } from "../../packages/web/src/server/app/state.ts";

const node = (type, id, fields = {}) => ({ type, id, title: id, slug: id, ...fields });

const tree = {
  product: [
    node("area", "oven", {
      title: "The oven", summary: "Bakes what was ordered.",
      children: [
        node("capability", "bake", { title: "Bake a loaf", metAt: "abc" }),
        node("constraint", "heat", { title: "Never above 250 degrees" }),
      ],
    }),
  ],
  changes: [
    node("change", "timer", {
      title: "Ring when the bread is ready", shortTitle: "A timer", summary: "The oven rings.", priority: "high",
      question: "How loud?", assignee: "Bo Chen <bo@bakery.example>", status: "in_progress", blockedBy: ["scale"],
      acceptanceCriteria: ["It rings once", "It can be turned off"],
      amends: [{ target: "ring", delta: "added", title: "Ring when done", under: "oven" }, { target: "bake", delta: "modified" }],
      children: [
        node("task", "bell", { status: "completed", summary: "Adds the bell." }),
        node("task", "switch", { status: "in_progress" }),
        node("task", "paint"),
      ],
    }),
    node("change", "scale", { title: "Weigh the flour", acceptanceCriteria: ["It weighs"] }),
    node("change", "door", { status: "completed", completedAt: "2026-03-02T10:00:00.000Z", acceptanceCriteria: ["It shuts"] }),
    node("change", "smoke", { status: "cancelled", endedAt: "2026-03-03T10:00:00.000Z" }),
  ],
};

/** A build as its record tells it: one that ended an hour before `now`, unless said otherwise. */
const run = (id, taskId, record = {}) => ({
  ...runFactsOf({
    id, taskId, status: "completed", startedAt: "2026-03-04T08:00:00.000Z", finishedAt: "2026-03-04T09:00:00.000Z", ...record,
  }),
  log: readLog([{ kind: "brief_loaded", at: "2026-03-04T08:00:01.000Z", summary: "" }], null),
});
const quickReview = {
  model: "m", reviews: 2, usable: 2,
  findings: [{ id: "q1", reviewer: 1, title: "It sticks", location: "src/door.ts:shut", outcome: "deferred", reason: "Too large for this change." }],
  fix: { vendor: "v", model: "m", findings: ["q1"], changedFiles: ["src/door.ts"], undone: "the check of the fix found a problem" },
};
const runs = [
  { ...run("ringing", "switch", { status: "running", finishedAt: undefined }), liveness: "live" },
  ...[1, 2, 3].map((n) => run(`weighing-${n}`, "scale", { status: "failed" })),
  run("shutting", "door", { startedAt: "2026-03-02T08:00:00.000Z", commits: [{ sha: "c".repeat(40), subject: "Shut the door" }], quickReview }),
];

const plan = composePlan({ of: "plan", title: "Bakery", tree, unread: 0 }, "Ann Lee <ann@bakery.example>");
const work = composeWork({
  project: { name: "bakery", description: "Bread, by the hour." },
  plan,
  building: { runs, today: "2026-04-04", stuckAfter: 3, whereIs: () => "here" },
  unreadRuns: 0,
  unreadLogs: 0,
});
const answer = { nodes: [...work.nodes, ...plan.product.nodes], edges: [...work.edges, ...plan.product.edges] };

const declared = new Map(schema.definitions.map((def) => [def.kind, def]));

/** What the pages would misread in these records, one line for each. */
function misfits({ nodes, edges }) {
  const kindOf = new Map(nodes.map((n) => [n.id, n.kind]));
  const said = nodes.flatMap(({ id, kind, ...fields }) => {
    const def = declared.get(kind);
    if (!def) return [`${id}: no page knows the kind "${kind}"`];
    const read = def.fields.strict().safeParse(fields);
    return read.success ? [] : read.error.issues.map((i) => `${kind} ${id}: ${[...i.path, i.message].join(" ")}`);
  });
  for (const { kind, from, to } of edges) {
    const link = declared.get(kindOf.get(from))?.edges?.[kind];
    if (!link) said.push(`no page knows the link "${kind}" from a ${kindOf.get(from)}`);
    else if (!link.to.includes(kindOf.get(to))) said.push(`"${kind}" may not lead to a ${kindOf.get(to)}`);
    else if (link.cardinality === "one" && edges.filter((e) => e.kind === kind && e.from === from).length > 1) {
      said.push(`"${kind}" may lead from ${from} to one record only`);
    }
  }
  return said;
}

describe("an answer made by a project's own server", () => {
  it("fits what the desktop pages declare, with no field or link they don't know", () => {
    expect(misfits(answer)).toEqual([]);
  });

  it("would be caught with a wrong type, an unknown field, an unknown link or a wrong end", () => {
    const [first, ...others] = answer.nodes;
    expect(misfits({ nodes: [{ ...first, label: ["Bakery"] }, ...others], edges: [] })).toHaveLength(1);
    expect(misfits({ nodes: [{ ...first, colour: "red" }, ...others], edges: [] })).toHaveLength(1);
    expect(misfits({ nodes: answer.nodes, edges: [{ kind: "likes", from: "timer", to: "scale" }] })).toHaveLength(1);
    expect(misfits({ nodes: answer.nodes, edges: [{ kind: "about", from: "timer", to: "scale" }] })).toHaveLength(1);
  });

  it("is a plan and builds that fill every field and link the server sends today", () => {
    const fields = {};
    for (const { id: _, kind, ...rest } of answer.nodes) fields[kind] = [...new Set([...(fields[kind] ?? []), ...Object.keys(rest)])].sort();
    expect(fields).toEqual({
      project: ["firstKept", "label", "open", "summary"],
      part: ["label", "one", "order"],
      ability: ["label", "order", "state"],
      rule: ["label"],
      request: [
        "done", "holder", "keptOn", "label", "lines", "order", "plain", "priority", "question", "said", "size", "stage", "stuck",
        "trouble", "troubleWhy", "where",
      ],
      step: ["label", "log", "note", "order", "seconds", "stage", "stages", "startedAt", "state", "undone"],
      run: ["failed", "label", "seconds", "startedAt", "state", "took"],
      review: ["label", "order", "reads", "state"],
      problem: ["label", "order", "state", "where", "why"],
      save: ["label", "ref"],
    });
    expect([...new Set(answer.edges.map((e) => e.kind))].sort()).toEqual([
      "ability-of", "about", "adds", "after", "raised-by", "review-of", "rule-of", "run-of", "saved-by", "step-of",
    ]);
  });
});
