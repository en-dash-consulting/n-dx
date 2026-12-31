import { z } from "@graview/core";

/*
 * WHAT SETTING UP WRITES DOWN. n-dx reads a folder and comes back with what
 * the product does, how the code is grouped and what it would need before a
 * release. `Found` is that answer; `recordsOf` is the same thing as records.
 * The act and the opening moments both use it, so a project set up on the
 * page and one that opens already set up are the same project.
 */
const line = z.string().min(1).max(120);
export const found = z.object({
  id: z.string().min(1), label: z.string().min(1).max(60), summary: z.string(), users: z.string(), runsOn: z.string(),
  parts: z.array(z.object({ id: z.string().min(1), label: z.string().min(1).max(60), one: z.string(), lives: z.array(z.string()), rules: z.array(line), does: z.array(z.object({ id: z.string().min(1), label: line })) })),
  code: z.array(z.object({ id: z.string().min(1), label: z.string().min(1).max(60), one: z.string(), files: z.number().int().min(1), tier: z.enum(["seen", "underneath", "shared"]), relies: z.array(z.string()) })),
  checks: z.array(z.object({ label: z.string().min(1).max(80), inPlace: z.boolean() })),
});
export type Found = z.infer<typeof found>;
export type Records = { nodes: ({ id: string; kind: string } & Record<string, unknown>)[]; edges: { kind: string; from: string; to: string }[] };

/** What n-dx found in a folder, as the records every page reads. */
export function recordsOf(f: Found, ai: string): Records {
  const s: Records = { nodes: [], edges: [] };
  const put = (kind: string, id: string, fields: Record<string, unknown>, ties: [string, string][] = []) => { s.nodes.push({ id, kind, ...fields }); for (const [edge, to] of ties) s.edges.push({ kind: edge, from: id, to }); };
  put("project", f.id, { label: f.label, summary: f.summary, users: f.users, runsOn: f.runsOn, open: true, keptSinceAnalysis: 0 }, [["builds-with", ai]]);
  f.code.forEach(({ relies, ...c }, order) => put("code", c.id, { ...c, order }, relies.map((to) => ["relies-on", to])));
  f.parts.forEach((p, order) => {
    put("part", p.id, { label: p.label, one: p.one, order }, p.lives.map((to) => ["lives-in", to]));
    p.does.forEach((d, at) => put("ability", d.id, { label: d.label, state: "works", order: at }, [["ability-of", p.id]]));
    p.rules.forEach((label, at) => put("rule", `r-${p.id}-${at}`, { label }, [["rule-of", p.id]]));
  });
  f.checks.forEach((c, order) => put("check", `k-${order}`, { ...c, order }));
  put("running", `p-${f.id}`, { label: f.label, note: "Dashboard server", state: "fine", memory: 0.2, count: 1, port: "54082", ports: 1, since: "just now", order: 1 }, [["started-by", "p-hub"]]);
  return s;
}
