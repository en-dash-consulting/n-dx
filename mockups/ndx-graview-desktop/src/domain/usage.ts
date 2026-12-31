/*
 * WHOSE WEEK IT IS. An AI plan is one allowance shared by every project on
 * this computer and by the person's own chats, so a project left alone could
 * use all of it. This works out who used what, and whether the open project
 * may start another build. The acts ask it before they start one, so a limit
 * holds for every page and every assistant, not only where a button is grey.
 *
 * What is known, and from where: the plan's total and the moment it starts
 * again come from the AI; what each build used is counted here; whatever is
 * left over was used outside n-dx.
 */
export type Rec = { id: string; kind: string; label: string } & Record<string, any>;
export interface Records { getNode(id: string): unknown; nodesOfKind(kind: never): Iterable<unknown>; in(id: string, edge: never): Iterable<unknown>; out(id: string, edge: never): Iterable<unknown> }
export interface Share { id: string; label: string; used: number }
export interface Week {
  ai: Rec;
  /** Everything on this plan this week, 0 to 1. */
  used: number;
  projects: Share[];
  outside: number;
  /** What the open project spent it on, largest first. */
  builds: Share[]; also: Share[];
}

const HAIR = 1e-9;
const sum = (list: { used: number }[]) => list.reduce((n, x) => n + x.used, 0);
const all = (g: Records, kind: string) => [...g.nodesOfKind(kind as never)] as Rec[];
const out = (g: Records, id: string, edge: string) => [...g.out(id, edge as never)] as Rec[];
const into = (g: Records, id: string, edge: string) => [...g.in(id, edge as never)] as Rec[];

/** What the pages read before any project is set up. */
export const NOWHERE: Rec = { id: "", kind: "project", label: "No project yet" };
export const openProject = (g: Records): Rec => all(g, "project").find((p) => p["open"]) ?? NOWHERE;
const builtWith = (g: Records, id: string) => (id ? out(g, id, "builds-with")[0] : undefined);
/** The assistant that builds, unless a build says another. */
export const builderOf = (g: Records): Rec => builtWith(g, openProject(g).id) ?? (g.getNode("claude") as Rec);
/** The most a project may use this week, or undefined when nobody set one. */
export const mostOf = (p: Record<string, unknown>) => (p["atMost"] === undefined ? undefined : Math.min(1, Number(p["atMost"]) + Number(p["more"] ?? 0)));

export function weekOf(g: Records, id: string): Week {
  const ai = g.getNode(id) as Rec, since = String(ai["began"]).slice(0, 10), mine = openProject(g).id;
  const own = (r: Rec) => Number(r["used"] ?? 0) - Number(r["usedBefore"] ?? 0);
  const builds = all(g, "request").filter((r) => own(r) > HAIR && String(r["keptOn"] ?? since) >= since)
    .filter((r) => (out(g, into(g, r.id, "run-of")[0]?.id ?? "", "run-by")[0]?.id ?? "claude") === id)
    .map((r) => ({ id: r.id, label: String(r["label"]), used: own(r) })).sort((a, b) => b.used - a.used);
  const uses = into(g, id, "use-of").map((u) => ({ id: u.id, label: String(u["label"]), used: Number(u["share"]), by: out(g, u.id, "use-by")[0]?.id }));
  const projects = all(g, "project").map((p) => ({ id: p.id, label: String(p["label"]), used: sum(uses.filter((u) => u.by === p.id)) + (p.id === mine ? sum(builds) : 0) }));
  const outside = sum(uses.filter((u) => !u.by));
  return { ai, projects, outside, builds, also: uses.filter((u) => u.by === mine), used: Math.min(1, sum(projects) + outside) };
}

/** Why a new build may not start: the whole plan is used up, or this project reached its own limit. */
export function stoppedBy(g: Records): "plan" | "limit" | undefined {
  const project = openProject(g), week = weekOf(g, builderOf(g).id), most = mostOf(project);
  if (week.used >= 1 - HAIR) return "plan";
  return project.id && most !== undefined && week.projects.find((p) => p.id === project.id)!.used >= most - HAIR ? "limit" : undefined;
}
