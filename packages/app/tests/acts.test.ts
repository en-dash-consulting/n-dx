import { describe, expect, it } from "vitest";
import type { AppActName, AppActs, AppState } from "../src/contract.js";
import { APP_KINDS } from "../src/contract.js";
import { acts } from "../src/domain/acts.js";
import { schema } from "../src/domain/schema.js";
import { fixture } from "../src/source/fixture.js";
import { storeOf, YOU } from "../src/source/store.js";
import { actOn } from "./fake/server.js";

/** What the records are after an act that must not be refused. */
async function done<Name extends AppActName>(state: AppState, name: Name, args: AppActs[Name]): Promise<AppState> {
  const after = await actOn(state, name, args);
  if (typeof after === "string") throw new Error(after);
  return after;
}
const recordOf = (state: AppState, id: string) => state.nodes.find((n) => n.id === id);

/** The acts that change no record: they start or read something, or are about files no record names yet. */
type Elsewhere = "read" | "try-it" | "stop-trying" | "files-back" | "files-fine";
type LocalAct = Exclude<AppActName, Elsewhere>;

const draft = {
  label: "Mark a favorite", plain: "A walk can be a favorite.", done: ["A star shows on it"], plan: ["Add the star"], part: "logbook",
};

/** One use of every act, typed by the contract, and what has to be done first for it to make sense. */
const USES: { [K in LocalAct]: { args: AppActs[K]; first?: [LocalAct, AppActs[LocalAct]][] } } = {
  save: { args: { said: "let me star a walk", draft, build: true } },
  agree: {
    args: {
      id: "sharing", question: "Should a link stop working after a while?", answer: "After a month", done: ["A link opens the route"],
    },
  },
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
  "limit-week": { args: { most: 0.5 } },
  "correct-project": { args: { field: "users", said: "Anybody who walks" } },
  "correct-part": { args: { id: "routes", leftOut: true } },
  "add-part": { args: { label: "Members", one: "Who is in the club." } },
};

describe("the acts", () => {
  it("are the contract's, less the ones that change no record", () => {
    expect(acts.map((a) => a.name).sort()).toEqual(Object.keys(USES).sort());
  });

  it.each(Object.entries(USES))("%s works with the contract's arguments", async (name, { args, first = [] }) => {
    let was = fixture;
    for (const [before, its] of first) was = await done(was, before, its as never);
    const after = await done(was, name as LocalAct, args as never);
    expect([after.nodes, after.edges]).not.toEqual([was.nodes, was.edges]);
  });

  it("say why not when they are refused", async () => {
    expect(await actOn(fixture, "keep", { id: "search" })).toBe("Only a finished result can be kept.");
  });

  it("keep a result on the server's day, not this computer's", async () => {
    const after = await done(fixture, "keep", { id: "distance" });
    expect(recordOf(after, "distance")).toMatchObject({ stage: "kept", keptOn: fixture.now.slice(0, 10) });
  });

  it("write finish lines as the server does, one text with a line for each", async () => {
    const after = await done(fixture, "agree", { id: "sharing", done: ["A link opens the route", "It stops after a month"] });
    expect(recordOf(after, "sharing")).toMatchObject({ stage: "ready", done: "A link opens the route\nIt stops after a month" });
  });
});

describe("the pages' own store", () => {
  it("refuses every write that did not come from the server", async () => {
    const store = await storeOf(fixture);
    for (const act of ["edit-request", "add-request", "remove-request", "connect-about"]) {
      expect(store.permits({ name: act, args: { id: "search", label: "x" } }, YOU).ok, act).toBe(false);
    }
    expect(() => store.apply({ name: "edit-request", args: { id: "search", label: "x" } }, { author: YOU })).toThrow();
    expect(store.graph.getNode("search")).toMatchObject({ label: "Search the logbook" });
    expect(store.permittedMutations(YOU)).toEqual([]);
  });
});

describe("the records", () => {
  it("have one kind for each in the contract", () => {
    expect([...schema.kinds].sort()).toEqual([...APP_KINDS].sort());
  });
});
