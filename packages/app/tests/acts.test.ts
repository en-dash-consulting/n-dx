import { describe, expect, it } from "vitest";
import type { AppActName, AppActs } from "../src/contract.js";
import { APP_KINDS } from "../src/contract.js";
import { acts } from "../src/domain/acts.js";
import { schema } from "../src/domain/schema.js";
import { fixture, fixtureStore } from "../src/source/fixture.js";
import { act } from "../src/ui/model.js";

/** The acts that change no record: they start something or read something. */
type Elsewhere = "read" | "try-it" | "stop-trying";
type LocalAct = Exclude<AppActName, Elsewhere>;

const draft = {
  label: "Mark a favorite", plain: "A walk can be a favorite.", done: ["A star shows on it"], plan: ["Add the star"], part: "logbook",
};

/** One use of every act, typed by the contract, and what has to be done first for it to make sense. */
const USES: { [K in LocalAct]: { args: AppActs[K]; first?: [LocalAct, AppActs[LocalAct]][] } } = {
  save: { args: { said: "let me star a walk", draft, build: true } },
  agree: { args: { id: "sharing", answer: "After a month", done: ["A link opens the route"] } },
  "sort-into": { args: { id: "sharing", part: "logbook" } },
  "build-sooner": { args: { id: "export" } },
  "build-now": { args: { id: "search", without: ["no-tests"] } },
  "stop-build": { args: { id: "photos" } },
  "carry-on": { args: { id: "photos" }, first: [["stop-build", { id: "photos" }]] },
  tick: { args: { id: "distance", line: 0, seen: true } },
  keep: { args: { id: "distance" } },
  "put-back": { args: { id: "weather" } },
  "bring-back": { args: { id: "weather" }, first: [["put-back", { id: "weather" }]] },
  "ask-tweak": { args: { id: "distance", said: "Show feet as well" } },
  "fix-finding": { args: { id: "long-page" } },
  "mark-fine": { args: { id: "long-page" } },
  "limit-week": { args: { most: null } },
  "correct-project": { args: { field: "users", said: "Anybody who walks" } },
  "correct-part": { args: { id: "routes", leftOut: true } },
  "add-part": { args: { label: "Members", one: "Who is in the club." } },
};

describe("the acts", () => {
  it("are the contract's, less the ones that change no record", () => {
    expect(acts.map((a) => a.name).sort()).toEqual(Object.keys(USES).sort());
  });

  it.each(Object.entries(USES))("%s works with the contract's arguments", async (name, { args, first = [] }) => {
    const store = await fixtureStore();
    for (const [before, its] of first) expect(act(store as never, before, its as never)).toBeUndefined();
    const records = () => JSON.stringify([store.graph.allNodes(), store.graph.allEdges()]), was = records();
    expect(act(store as never, name as LocalAct, args as never)).toBeUndefined();
    expect(records()).not.toBe(was);
  });

  it("say why not, and change nothing, when they are refused", async () => {
    const store = await fixtureStore();
    expect(act(store as never, "keep", { id: "search" })).toBe("Only a finished result can be kept.");
    expect((store.graph.getNode("search") as { stage?: string }).stage).toBe("ready");
  });

  it("keep a result on the server's day, not this computer's", async () => {
    const store = await fixtureStore();
    act(store as never, "keep", { id: "distance" });
    expect(store.graph.getNode("distance")).toMatchObject({ stage: "kept", keptOn: fixture.now.slice(0, 10) });
  });
});

describe("the records", () => {
  it("have one kind for each in the contract", () => {
    expect([...schema.kinds].sort()).toEqual([...APP_KINDS].sort());
  });
});
