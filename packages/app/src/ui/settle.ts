import type { AppActName } from "../contract.js";
import type { Req, Shop } from "./model.js";

/*
 * WHAT A REQUEST STILL LACKS before it could be built: an answer, a way to
 * know it is finished, a part of the project. It is settled on /ask/<id>, and
 * every page that leads there says so in these words.
 */
export type Missing = "answer" | "finish" | "part";

const SETTLES: Record<Missing, { act: AppActName; said: string; action: string }> = {
  answer: { act: "agree", said: "One question has to be answered first.", action: "Answer" },
  finish: {
    act: "agree", said: "It's only kept for now: nobody has said yet how to tell when it's finished.", action: "Say when it's finished",
  },
  part: { act: "sort-into", said: "It still has to be put in a part of the project.", action: "Choose its part" },
};

/** Empty for one that is being built, or was. A project with no parts has none to put it in. */
export function missingIn(shop: Shop, r: Req): Missing[] {
  if (!shop.pending.some((p) => p.id === r.id)) return [];
  return [
    ...(r.question ? ["answer" as const] : []), ...(r.done.length ? [] : ["finish" as const]),
    ...(shop.parts.length && isLoose(r) ? ["part" as const] : []),
  ];
}
/** One with a turn is built as it is, and one that was built before was past that. */
const isLoose = (r: Req) => r.held === "no part" || !(r.part || r.runs.length || r.turn !== undefined);
export const canSettle = (shop: Shop, missing: Missing) => shop.can(SETTLES[missing].act);

/** What it lacks, in a sentence or two, and the way there when something can be done about it here. */
export function lackOf(shop: Shop, r: Req): { said: string; way?: { to: string; action: string } } | undefined {
  const missing = missingIn(shop, r), able = missing.filter((m) => canSettle(shop, m)), [first] = able;
  if (!missing.length) return undefined;
  const said = missing.map((m) => SETTLES[m].said).join(" "), to = `/ask/${r.id}`;
  return { said, ...(first ? { way: { to, action: able.length > 1 ? "Agree on the details" : SETTLES[first].action } } : {}) };
}
