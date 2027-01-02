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

/** The acts that change no record: they start or read something. */
type Elsewhere = "read" | "try-it" | "stop-trying" | "my-version-back";
type LocalAct = Exclude<AppActName, Elsewhere>;

const draft = {
  label: "Mark a favorite", plain: "A walk can be a favorite.", done: ["A star shows on it"], plan: ["Add the star"], part: "logbook",
};

/** The fixture with some fields of one request changed. */
const having = (id: string, fields: Record<string, unknown>): AppState =>
  ({ ...fixture, nodes: fixture.nodes.map((n) => (n.id === id ? { ...n, ...fields } : n)) });
const WHY = "The build changed a file of yours.", OWN = { filesKept: ["notes.txt"], troubleWhy: WHY };

/** One use of every act, typed by the contract, and what has to be done first, or be so, for it to make sense. */
const USES: { [K in LocalAct]: { args: AppActs[K]; first?: [LocalAct, AppActs[LocalAct]][]; given?: AppState } } = {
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
  "files-back": { args: { id: "distance" }, given: having("distance", OWN) },
  "files-fine": { args: { id: "distance" }, given: having("distance", OWN) },
  "save-files": {
    args: { id: "search", files: [{ path: "logo.png", fingerprint: "one" }] },
    given: having("search", { toSave: { files: [{ path: "logo.png", fingerprint: "one" }] } }),
  },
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

  it.each(Object.entries(USES))("%s works with the contract's arguments", async (name, { args, first = [], given = fixture }) => {
    let was = given;
    for (const [before, its] of first) was = await done(was, before, its as never);
    const after = await done(was, name as LocalAct, args as never);
    expect([after.nodes, after.edges]).not.toEqual([was.nodes, was.edges]);
  });

  it("say why not when they are refused", async () => {
    expect(await actOn(fixture, "keep", { id: "search" })).toBe("Only a finished result can be kept.");
  });

  const fieldsOf = (state: AppState, id: string, fields: string[]) => fields.map((field) => recordOf(state, id)?.[field]);

  it.each(["files-back", "files-fine"] as const)("%s lets go of the files and of why, and leaves what else went wrong", async (name) => {
    const fields = ["filesKept", "troubleWhy", "trouble"], trouble = "Some tests do not pass.";
    const alone = await done(having("distance", OWN), name, { id: "distance" });
    expect(fieldsOf(alone, "distance", fields)).toEqual([undefined, undefined, undefined]);
    const both = await done(having("search", { ...OWN, trouble }), name, { id: "search" });
    expect(fieldsOf(both, "search", fields)).toEqual([undefined, undefined, trouble]);
  });

  it.each(["files-back", "files-fine"] as const)("refuse %s while it is being built, and when there are no such files", async (name) => {
    expect(await actOn(having("photos", OWN), name, { id: "photos" })).toBe("You can settle this when the build has ended.");
    expect(await actOn(fixture, name, { id: "distance" })).toMatch(/no copy/);
  });

  it("set aside what a failed build left, and leave the request in line with why it failed", async () => {
    const was = having("search", { trouble: "Some tests do not pass.", stillInFolder: true });
    const after = await done(was, "stop-build", { id: "search" }), order = recordOf(was, "search")?.["order"];
    expect(recordOf(after, "search")).toMatchObject({ stage: "ready", trouble: "Some tests do not pass.", order });
    expect(fieldsOf(after, "search", ["stillInFolder", "outWas"])).toEqual([undefined, undefined]);
    expect(await actOn(fixture, "stop-build", { id: "search" })).toBe("It is not being built.");
  });

  it("keep why the person's own files wait when the build is stopped", async () => {
    expect(recordOf(await done(having("photos", OWN), "stop-build", { id: "photos" }), "photos")).toMatchObject(OWN);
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
