import type { ActReply, AppActName, AppActs, AppNode, AppState, Asking, Reading, WayOn } from "../../src/contract.js";

/*
 * WHAT A PROJECT'S SERVER SAYS WHILE SOMEBODY ASKS, for the fake one. It goes
 * by plain rules over the words, so each answer a reading can be comes from
 * words anybody can type:
 *
 *   "Can I …?"                      an answer
 *   up to three words               one question, and one more after an answer that says "not sure"
 *   the name of a request           the request that is here already
 *   something "broken" or "wrong"   a draft of a fix
 *   anything else                   a draft of something new
 *
 * After two answers it asks nothing more, and the draft says what it took for granted.
 *
 * The questions and refusals are in the words of packages/web/src/server/app/.
 */
export const GRANTED = "This is for everybody, since you didn't say who it is for.";
export const VAGUE: Asking = {
  ask: "Who is it for?", why: "Members and visitors see different pages.", picks: ["Members", "Visitors", "Both"],
};
/** The same thing asked in other words, as a real one does. */
const STILL_VAGUE: Asking = { ...VAGUE, ask: "Which people should notice it first?" };
const SOMETHING_NEW = "It's something new", MOST_OFFERED = 6;
const NEW_OR_FIX = "Is this something new, or does it fix something that does not work?";

/** What setting aside takes along, as the server says it beside its way on. */
export const GOES_ALONG = "Everything that changed in this folder since the build began is set aside with it, also what you changed "
  + "yourself. It is kept, not thrown away.";

const plain = (words: string) => words.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const isFix = (words: string) => /\b(broken|wrong)\b/i.test(words);
/** Words that don't tell a fix from something new. */
const unclear = (words: string) => !isFix(words) && /\bshould\b/i.test(words);
const refused = (said: string, ways: WayOn[]): ActReply => ({ ok: false, said, ways });

function readingOf(state: AppState, { said, before = [], answer }: AppActs["read"]): Reading {
  const answers = before.length + (answer ? 1 : 0), unsure = !!answer && /\bnot sure\b/i.test(answer);
  const of = (kind: string) => state.nodes.filter((n) => n.kind === kind);
  const same = answer ? undefined : of("request").find((r) => [r.label, String(r["said"])].some((x) => plain(x) === plain(said)));
  if (same) return { of: "already", id: same.id };
  if (!answer && said.endsWith("?")) return { of: "answer", said: "Yes. A member can do that from the page of a walk." };
  if ((!answer || unsure) && answers < 2 && said.split(/\s+/).length <= 3) return { of: "asking", asking: answer ? STILL_VAGUE : VAGUE };
  const words = said.split(/\s+/).slice(0, 8).join(" "), label = `${words[0]!.toUpperCase()}${words.slice(1)}`;
  const about = of("part").find((p) => said.toLowerCase().includes(p.label.toLowerCase().replace(/s$/, ""))) ?? of("part")[0];
  return {
    of: "draft",
    draft: {
      label, plain: "Members find it on the page of a walk, on a phone and on a computer.",
      done: ["It is on the page of a walk", "It looks right on a phone"], plan: ["Add it to the page", "Try it on a phone"],
      ...(about ? { part: about.id } : {}), ...(unclear(said) ? {} : { fix: isFix(said) }),
      ...(unsure ? { assumed: GRANTED } : {}),
    },
  };
}

function sorting(state: AppState, args: AppActs["sort-into"]): ActReply | undefined {
  const { fix, fixes, part } = args, r = state.nodes.find((n) => n.id === args.id), words = `${r?.label} ${r?.["said"]}`;
  if (fixes || fix === false) return undefined;
  const as = (answer: { fix: boolean } | { fixes: string }) => ({ act: "sort-into" as const, args: { id: args.id, part, ...answer } });
  if (fix === undefined && !isFix(words)) {
    if (!unclear(words)) return undefined;
    return refused(NEW_OR_FIX, [{ label: SOMETHING_NEW, ...as({ fix: false }) }, { label: "It's a fix", ...as({ fix: true }) }]);
  }
  const offered = state.edges.filter((e) => (e.kind === "ability-of" || e.kind === "rule-of") && e.to === part)
    .map((e) => state.nodes.find((n) => n.id === e.from)).filter((n): n is AppNode => !!n).slice(0, MOST_OFFERED);
  const said = offered.length ? "What does this fix? Choose what does not work as it should."
    : "There is nothing in that part yet that this could fix.";
  return refused(said, [
    ...offered.map((n) => ({ label: n.label, ...as({ fixes: n.id }) })),
    { label: "Choose another part", open: `/ask/${args.id}` }, { label: SOMETHING_NEW, ...as({ fix: false }) },
  ]);
}

/** What it says in place of doing the act, or undefined when the act is to be done. */
export function insteadOf(state: AppState, name: AppActName, args: unknown): ActReply | undefined {
  if (name === "read") return { ok: true, reading: readingOf(state, args as AppActs["read"]) };
  if (name === "sort-into") return sorting(state, args as AppActs["sort-into"]);
  if (name === "agree") {
    const { question, answer } = args as AppActs["agree"];
    if (question === undefined || (question.trim() && answer !== undefined)) return undefined;
    const ways = [{ label: "See pending work", open: "/pending" }];
    return refused("Something in what was sent could not be read, so nothing was changed.", ways);
  }
  if (name === "build-now" || name === "carry-on") {
    const { id } = args as { id: string }, left = state.nodes.some((n) => n.id === id && n["stillInFolder"]);
    const aside: WayOn = { label: "Set it aside", act: "stop-build", args: { id }, note: GOES_ALONG };
    return left ? { ok: false, said: "What the last build of this had done is still in the folder.", needs: "unsaved-work", ways: [aside] }
      : undefined;
  }
  if (name !== "save") return undefined;
  const { build, ...unbuilt } = args as AppActs["save"], { draft } = unbuilt;
  if (build && !state.can.includes("build-now")) {
    return refused("This app can't build a request yet, so nothing was saved. You can save it without building it.", [
      { label: "Save without building", act: "save", args: unbuilt }, { label: "See pending work", open: "/pending" },
    ]);
  }
  if (!draft?.part || draft.fix !== undefined || !unclear(unbuilt.said)) return undefined;
  const as = (fix: boolean) => ({ act: "save" as const, args: { ...unbuilt, ...(build ? { build } : {}), draft: { ...draft, fix } } });
  return refused(NEW_OR_FIX, [{ label: SOMETHING_NEW, ...as(false) }, { label: "It's a fix, sort it later", ...as(true) }]);
}
