import type { ActReply, AppActs, AppState } from "../../src/contract.js";
import { fixture } from "../../src/source/fixture.js";
import { actOn, type FakeServer } from "./server.js";

/*
 * A SAVE WHOSE BUILD IS REFUSED: the request is in the records, and the reply
 * is a refusal that has its `id`. No act of the practice server does that by
 * itself, so a test and the browser check have it do so here.
 */
type Refused = Extract<ActReply, { ok: false }>;
export const COPY = "n-dx keeps a copy of your unsaved files. Files git is set to ignore aren't copied.";

/** The longest one there is, with two ways on. */
export const UNSAVED = (id: string): Refused => ({
  ok: false, id, said: "You have changes in this folder that aren't saved yet.", needs: "unsaved-work",
  ways: [
    { label: "Build anyway", act: "build-now", args: { id, without: ["unsaved-work"] }, note: COPY },
    { label: "Try again", act: "build-now", args: { id } },
  ],
});

/** From here on `name` saves what is sent and refuses to build it. `fields` are what the record of it has besides. */
export function savesUnbuilt(
  server: FakeServer, name: "save" | "ask-tweak", refusal: (id: string) => Refused = UNSAVED,
  { fields = {}, state = fixture }: { fields?: Record<string, unknown>; state?: AppState } = {},
): void {
  server.before = async (one) => {
    if (!one.path.endsWith(`/act/${name}`)) return;
    const { build: _, ...args } = one.body as AppActs["save"], after = await actOn(state, name, args as AppActs[typeof name]);
    if (typeof after === "string") throw new Error(after);
    const here = new Set(state.nodes.map((n) => n.id)), made = after.nodes.find((n) => n.kind === "request" && !here.has(n.id));
    const id = made?.id ?? String((args as { id?: string }).id), stage = name === "ask-tweak" ? { stage: "ready" } : {};
    server.change({ ...after, nodes: after.nodes.map((n) => (n.id === id ? { ...n, ...stage, ...fields } : n)) });
    server.replies[name] = refusal(id);
  };
}
