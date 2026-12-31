import { describe, expect, it } from "vitest";
import { mountOf } from "../src/base.js";
import type { AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { storeOf } from "../src/source/store.js";
import { schema } from "../src/domain/schema.js";
import { read } from "../src/ui/model.js";
import { needs } from "../src/ui/needs.js";
import { ago, comesAt, countText, count, machineLine, planLine, sentence, whereOf } from "../src/ui/words.js";
import { buildOf, withAi } from "./builds.js";

const shopOf = async (state: AppState = fixture) => read(await storeOf(state), { ...state, heardAt: 0 });
/** The fixture with some fields of one record changed. */
const changed = (id: string, fields: Partial<AppNode>): AppState => ({
  ...fixture, nodes: fixture.nodes.map((n) => (n.id === id ? { ...n, ...fields } : n)),
});

describe("where the pages are mounted", () => {
  it.each([
    ["/", ""], ["/pending", ""], ["/app/", "/app"], ["/app/result/x", "/app"], ["/w/k/app/usage", "/w/k/app"],
    ["/p/one/app/", "/p/one/app"], ["/p/one/w/k/app/a/b", "/p/one/w/k/app"], ["/p/app/app/usage", "/p/app/app"], ["/application", ""],
  ])("%s is under %j", (path, mount) => expect(mountOf(path)).toBe(mount));
});

describe("what the pages read", () => {
  it("counts progress in finished steps and nothing else", async () => {
    const photos = (await shopOf()).inFlight[0]!;
    expect(photos.progress).toBeCloseTo(1 / 3);
    expect(whereOf(photos)).toBe("step 2 of 3 · reviewing");
  });

  it("pauses a build whose assistant can't work, and says so first", async () => {
    const shop = await shopOf(changed("claude", { state: "at its limit" }));
    expect(countText(shop)).toBe("1 paused");
    expect(needs(shop)[0]).toMatchObject({ title: "Claude reached its usage limit", body: "“Photos on a walk” is paused." });
  });

  it("leaves memory out when one program's can't be read", async () => {
    const whole = await shopOf(), part = await shopOf(changed("server", { memory: undefined }));
    expect(machineLine(whole)).toBe("3 programs · 0.9 GB");
    expect(machineLine(part)).toBe("3 programs");
  });

  it("does not call unread code healthy or an unread computer idle", async () => {
    const { healthLine } = await import("../src/ui/words.js");
    const shop = await shopOf({ ...fixture, nodes: [], edges: [], gaps: [{ about: "code", said: "x" }, { about: "computer", said: "x" }] });
    expect(healthLine(shop)).toBe("The code can't be read yet");
    expect(machineLine(shop)).toBe("This computer can't be read");
  });

  it("holds an invented project that has only what the records declare", () => {
    const declared = new Map(schema.definitions.map((def) => [def.kind as string, def]));
    const unknown = fixture.nodes.flatMap(({ id, kind, ...fields }) => {
      const read = declared.get(kind)!.fields.strict().safeParse(fields);
      return read.success ? [] : [`${id}: ${read.error.message}`];
    });
    expect(unknown).toEqual([]);
  });

  it("declares nothing that no project records", () => {
    const declared = schema.definitions.flatMap((def) => Object.keys(def.fields.shape).map((field) => `${def.kind}.${field}`));
    for (const field of ["request.used", "request.source", "request.sketch", "request.sketchSays", "review.seconds", "project.keptSinceAnalysis"]) {
      expect(declared).not.toContain(field);
    }
  });
});

describe("a build that failed", () => {
  const LIMIT = { trouble: "The AI reached its plan's limit, so the build stopped.", troubleWhy: "It can be built again once the plan has room." };
  /** "Print a year of walks", back in line after two builds of it. The newest is listed first, so the order can't be what tells them apart. */
  const failed = (): AppState => {
    const { nodes, edges, ...rest } = changed("export", LIMIT);
    const run = (id: string, fields: Record<string, unknown>) => ({ id, kind: "run" as const, label: "Build", state: "finished", ...fields });
    return {
      ...rest,
      nodes: [
        ...nodes, run("second", { startedAt: "2026-06-17T08:00:00Z", seconds: 9, failed: true }),
        run("first", { startedAt: "2026-06-16T08:00:00Z", seconds: 300 }),
      ],
      edges: [...edges, { kind: "run-of", from: "second", to: "export" }, { kind: "run-of", from: "first", to: "export" }],
    };
  };

  it("reads as failed and not as finished, newest build first", async () => {
    const request = (await shopOf(failed())).pending.find((r) => r.id === "export")!;
    expect(request.runs.map((r) => [r.id, r.state])).toEqual([["second", "failed"], ["first", "finished"]]);
  });

  it("needs the person, though its request is back in line", async () => {
    const shop = await shopOf(failed());
    expect(shop.pending.find((r) => r.id === "export")!.standing).toBe("ready");
    expect(needs(shop).find((n) => n.id === "stuck-export")).toEqual({
      id: "stuck-export", tone: "stop", action: "Look at it", to: "/building/export",
      title: "Print a year of walks", body: LIMIT.trouble,
    });
  });
});

describe("how much of a plan is used", () => {
  it("is said with the day it was recorded, unless that is today", async () => {
    const line = async (usedAt: string) => planLine((await shopOf(changed("claude", { usedAt }))).plan!, fixture.now);
    expect(await line("2026-06-17T02:00:00Z")).toBe("30% of this week's plan used");
    expect(await line("2026-06-16T02:00:00Z")).toBe("30% of this week's plan used, recorded yesterday");
  });

  it.each([
    ["no figure", { used: undefined }], ["no day it was recorded", { usedAt: undefined }], ["no week it belongs to", { resets: undefined }],
    ["a week that is over", { resets: "2026-06-17T09:00:00Z" }],
  ])("is not known with %s", async (_, fields) => {
    expect((await shopOf(changed("claude", fields))).plan).toBeUndefined();
  });

  it("stops new builds only when all of it is used, whatever limit the project once had", async () => {
    expect((await shopOf(changed("trailnotes", { atMost: 0.1 }))).stopped).toBe(false);
    expect((await shopOf(changed("claude", { used: 1 }))).stopped).toBe(true);
  });

  it("is said once when the AI is at its limit", async () => {
    const said = needs(await shopOf(changed("claude", { used: 1, state: "at its limit" }))).filter((n) => n.title.includes("Claude"));
    expect(said.map((n) => n.title)).toEqual(["Claude reached its usage limit"]);
    expect(needs(await shopOf(changed("claude", { used: 1 }))).map((n) => n.title)).toContain("This week's Claude plan is used up");
  });
});

describe("what needs the person", () => {
  const titles = async (state?: AppState) => needs(await shopOf(state)).map((n) => n.title);

  it("puts what can be settled now before an AI that nothing waits for", async () => {
    const state = changed("export", { trouble: "It stopped" });
    expect(await titles(state)).toEqual([
      "Distance in miles is ready to try", "Share a route by link needs an answer", "Print a year of walks", "Codex was signed out",
    ]);
  });

  it("puts a signed-out AI first while a build waits for it", async () => {
    expect((await titles(changed("claude", { state: "signed out" })))[0]).toBe("Claude was signed out");
  });

  it("leaves out an AI at its limit that no build waits for", async () => {
    expect(await titles(changed("codex", { state: "at its limit" }))).not.toContain("Codex reached its usage limit");
  });

  it("ends every sentence once, whether or not the records ended it", async () => {
    for (const trouble of ["The build stopped.", "The build stopped"]) {
      const bodies = needs(await shopOf(changed("export", { trouble }))).map((n) => n.body);
      expect(bodies).toContain("The build stopped.");
      expect(bodies.filter((b) => b.endsWith(".."))).toEqual([]);
    }
  });
});

describe("words and figures", () => {
  it.each([
    ["It stopped", "It stopped."], ["It stopped. ", "It stopped."], ["Which one?", "Which one?"],
    ["It is “done.”", "It is “done.”"], ["", ""],
  ])(
    "%j as a sentence is %j", (words, said) => expect(sentence(words)).toBe(said),
  );
  it("puts a comma in a number over 999", () => expect(count(1895, "request")).toBe("1,895 requests"));
});

describe("how long ago", () => {
  it.each([
    ["2026-06-17", "today"], ["2026-06-16", "yesterday"], ["2026-06-14", "on Sunday"], ["2026-06-08", "last week"],
    ["2026-06-01", "2 weeks ago"], ["2026-05-02", "last month"], ["2026-02-02", "in February"], ["2025-02-02", "in February 2025"],
  ])("%s is %s", (day, said) => expect(ago(day, fixture.now)).toBe(said));
});

it("counts the step a build is on by its place, also when a later one was built first", async () => {
  const shop = await shopOf({
    ...fixture,
    nodes: fixture.nodes.map((n) => {
      if (n.id === "photos-1") return { ...n, state: "next", stage: undefined, stages: undefined };
      return n.id === "photos-3" ? { ...n, state: "done" } : n;
    }),
  });
  const r = shop.requests.find((x) => x.id === "photos")!;
  expect(r.steps.map((s) => s.state)).toEqual(["next", "working", "done"]);
  expect(whereOf(r)).toBe("step 2 of 3 · reviewing");
});

it.each([
  ["2026-12-31T22:00:00Z", /^today at /], ["2027-01-01T22:00:00Z", /^tomorrow at /],
  ["2027-01-06T22:00:00Z", /^on Wednesday, January 6 at /], ["2027-03-03T22:00:00Z", /^on Wednesday, March 3, 2027 at /],
])("names the year of a day to come only when it is not close: %s", (iso, said) => {
  expect(comesAt(iso, "2026-12-31T18:00:00Z")).toMatch(said);
});

describe("the AI of a build", () => {
  const out = { state: "signed out" }, working = [{ state: "working", stage: "building" }];
  const one = async (state: AppState) => (await shopOf(state)).requests[0]!;

  it("is the one its own record names, and nobody's when it names none", async () => {
    expect((await one(buildOf({ steps: working, runs: [{ state: "working", by: "codex" }] }))).ai?.label).toBe("Codex");
    const unknown = await one(withAi(out, buildOf({ steps: working, runs: [{ state: "working" }] })));
    expect(unknown.ai).toBeUndefined();
    expect(unknown.standing).toBe("building");
  });

  it("is the project's own while there is no build yet", async () => {
    const waiting = await one(withAi(out, buildOf({ steps: [{}] })));
    expect(waiting.ai?.label).toBe("Claude");
    expect(waiting.standing).toBe("paused");
  });
});
