/*
 * HOW MUCH OF AN AI'S WEEK IS USED. A plan is one allowance shared by every
 * project on this computer and by the person's own chats, and only its total
 * is recorded, now and then, by the AI itself. What each project used is said
 * only where there is a record of it, and no server sends one yet.
 */
export type Rec = { id: string; kind: string; label: string } & Record<string, unknown>;
export interface Records {
  nodesOfKind(kind: string): Iterable<unknown>;
  in(id: string, edge: string): Iterable<unknown>;
  out(id: string, edge: string): Iterable<unknown>;
}
export interface Week {
  /** Everything on this plan this week, 0 to 1. */
  used: number;
  /** When the AI said so. It can be days ago. */
  usedAt: string;
  /** When the week starts again. */
  resets: string;
}

/** What was used of an AI's plan by one project, or outside n-dx. */
export interface Used { id: string; label: string; share: number }

/** The largest first. Empty when nobody recorded it, and then no page mentions a split. */
export const splitOf = (graph: Pick<Records, "in" | "out">, ai: Rec): Used[] =>
  ([...graph.in(ai.id, "use-of")] as Rec[]).map((use) => {
    const [project] = [...graph.out(use.id, "use-by")] as Rec[];
    return { id: use.id, label: project?.label ?? use.label, share: Number(use["share"]) };
  }).filter((use) => use.share > 0).sort((a, b) => b.share - a.share);

/**
 * The week `now` is in. Undefined when the figure is not recorded, or it is
 * not known how old it is or which week it is about: it could be last week's.
 * Then the pages say nothing about the plan rather than "0%".
 */
export function weekOf(ai: Rec, now: string): Week | undefined {
  const { used, usedAt, resets } = ai;
  if (typeof used !== "number" || typeof usedAt !== "string" || typeof resets !== "string") return undefined;
  return Date.parse(resets) > Date.parse(now) ? { used, usedAt, resets } : undefined;
}
