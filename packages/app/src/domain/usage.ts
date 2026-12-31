/*
 * WHOSE WEEK IT IS. An AI plan is one allowance shared by every project on
 * this computer and by the person's own chats. The `use` records say who used
 * what of it. Without any, nothing here is known, and the pages say nothing
 * about the plan rather than "0%".
 */
export type Rec = { id: string; kind: string; label: string } & Record<string, unknown>;
export interface Records {
  nodesOfKind(kind: string): Iterable<unknown>;
  in(id: string, edge: string): Iterable<unknown>;
  out(id: string, edge: string): Iterable<unknown>;
}
export interface Share { id: string; label: string; used: number }
export interface Week {
  ai: Rec;
  /** Everything on this plan this week, 0 to 1. */
  used: number;
  projects: Share[];
  outside: number;
}

/** Shares are sums of fractions, so "all of it" allows for rounding. */
const HAIR = 1e-9;
const sum = (list: readonly { used: number }[]) => list.reduce((n, x) => n + x.used, 0);

export function weekOf(graph: Records, ai: Rec): Week | undefined {
  const uses = [...graph.in(ai.id, "use-of")] as Rec[];
  if (!uses.length) return undefined;
  const spent = uses.map((u) => ({ used: Number(u["share"]), by: ([...graph.out(u.id, "use-by")] as Rec[])[0]?.id }));
  const projects = ([...graph.nodesOfKind("project")] as Rec[])
    .map((p) => ({ id: p.id, label: p.label, used: sum(spent.filter((u) => u.by === p.id)) }));
  const outside = sum(spent.filter((u) => !u.by));
  return { ai, projects, outside, used: Math.min(1, sum(spent)) };
}

/** Why a new build may not start: the whole plan is used up, or this project reached its own limit. */
export function stoppedBy(week: Week | undefined, project: Rec | undefined): "plan" | "limit" | undefined {
  if (!week || !project) return undefined;
  if (week.used >= 1 - HAIR) return "plan";
  const most = project["atMost"] as number | undefined, mine = week.projects.find((p) => p.id === project.id)?.used ?? 0;
  return most !== undefined && mine >= most - HAIR ? "limit" : undefined;
}
