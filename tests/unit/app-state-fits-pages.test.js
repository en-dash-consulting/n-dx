/**
 * A project's server composes the desktop pages' records
 * (packages/web/src/server/app/) and the pages declare what they read
 * (packages/app/src/domain/schema.ts). Neither package imports the other, and
 * the contract between them types a record's own fields as unknown, so a field
 * renamed, retyped or added on one side is seen by neither typecheck.
 *
 * This holds an answer made by the server's own composer to the pages' own
 * declarations, strictly. The plan in it is invented and fills every field the
 * composer can send; a last test fails when a new field is not in it.
 */
import { describe, expect, it } from "vitest";
import { schema } from "../../packages/app/src/domain/schema.ts";
import { composeState } from "../../packages/web/src/server/app/state.ts";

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
    node("change", "scale", { title: "Weigh the flour" }),
    node("change", "door", { status: "completed", completedAt: "2026-03-02T10:00:00.000Z", acceptanceCriteria: ["It shuts"] }),
    node("change", "smoke", { status: "cancelled", endedAt: "2026-03-03T10:00:00.000Z" }),
  ],
};

const answer = composeState({
  project: { name: "bakery", description: "Bread, by the hour." },
  plan: { of: "plan", title: "Bakery", tree, unread: 0 },
  me: "Ann Lee <ann@bakery.example>",
}, new Date("2026-03-04T10:00:00.000Z"));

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

  it("is a plan that fills every field and link the server sends today", () => {
    const fields = {};
    for (const { id: _, kind, ...rest } of answer.nodes) fields[kind] = [...new Set([...(fields[kind] ?? []), ...Object.keys(rest)])].sort();
    expect(fields).toEqual({
      project: ["firstKept", "label", "open", "summary"],
      part: ["label", "one", "order"],
      ability: ["label", "order", "state"],
      rule: ["label"],
      request: ["done", "holder", "keptOn", "label", "order", "plain", "priority", "question", "said", "size", "stage"],
      step: ["label", "note", "order", "state"],
    });
    expect([...new Set(answer.edges.map((e) => e.kind))].sort()).toEqual(["ability-of", "about", "adds", "after", "rule-of", "step-of"]);
  });
});
