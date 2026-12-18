// Maps n-dx PRD items to the plain-language shape the page uses.
export const PRIORITIES = ["critical", "high", "medium", "low"];
const RANK = { critical: 0, high: 1, medium: 2, low: 3 };

export function stageOf(item) {
  switch (item.status) {
    case "completed": return "done";
    case "in_progress": return "building";
    case "failing": return "attention";
    case "blocked": return "blocked";
    case "deferred": return "later";
    default: return (item.acceptanceCriteria ?? []).length > 0 ? "ready" : "idea";
  }
}

export function simplify(item, reviewed = {}) {
  const criteria = item.acceptanceCriteria ?? [];
  return {
    id: item.id,
    title: item.title,
    summary: item.summary || item.description || "",
    priority: PRIORITIES.includes(item.priority) ? item.priority : "medium",
    starred: Boolean(item.prioritized),
    criteria,
    stage: stageOf(item),
    reviewed: reviewed[item.id] ?? null,
    updatedAt: item.lastModified ?? item.createdAt ?? null,
    createdAt: item.createdAt ?? null,
    failureReason: item.failureReason ?? null,
  };
}

export function sortItems(items) {
  return [...items].sort(
    (a, b) =>
      Number(b.starred) - Number(a.starred) ||
      RANK[a.priority] - RANK[b.priority] ||
      String(b.createdAt).localeCompare(String(a.createdAt)),
  );
}

export function visibleItems(rawItems, reviewed) {
  return sortItems(rawItems.filter((i) => i.status !== "deleted").map((i) => simplify(i, reviewed)));
}

export function titleFrom(text) {
  const one = String(text).trim().replace(/\s+/g, " ");
  const sentence = one.split(/(?<=[.!?])\s/)[0];
  return sentence.length <= 80 ? sentence.replace(/[.!?]$/, "") : `${sentence.slice(0, 77).trimEnd()}…`;
}

export function shippedMarkdown(items, project) {
  const done = items.filter((i) => i.stage === "done" && i.reviewed === "accepted");
  const lines = [`# What shipped${project ? ` in ${project}` : ""}`, ""];
  if (done.length === 0) lines.push("Nothing accepted yet.");
  for (const i of done) {
    lines.push(`## ${i.title}`);
    if (i.summary) lines.push("", i.summary);
    if (i.criteria.length) lines.push("", "Done when:", ...i.criteria.map((c) => `- ${c}`));
    lines.push("");
  }
  return lines.join("\n");
}
