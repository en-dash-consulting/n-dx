// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppGap, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, type Drawn } from "./draw.js";

let drawn: Drawn;
afterEach(() => drawn?.close());
const open = async (state: AppState = fixture, path = "/usage") => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const plan = (name: string) => [...main().querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === name)!;
const usage = (said: string): AppGap => ({ about: "usage", said });
const UNKNOWN = "How much of your Claude plan is used is not known.";
/** As a real answer has it: the AI that builds says nothing about its plan, and the other one does. */
const real = (): AppState => ({
  ...changed("codex", {
    state: "connected", role: "Can be used for builds", used: 0.02, usedAt: "2026-06-16T09:00:00Z", resets: "2026-06-21T15:00:00Z",
    windowLeft: 0.6,
  }, changed("claude", { used: undefined, usedAt: undefined, began: undefined, resets: undefined, role: "Used for builds" })),
  gaps: [usage(UNKNOWN)],
});

describe("how much of a plan is used", () => {
  it("is a bar with the day it is from and when the week starts again", async () => {
    await open(real());
    const codex = plan("Codex");
    expect(codex.textContent).toContain("2% of this week's plan used, recorded yesterday.");
    expect(codex.textContent).toMatch(/The week starts again on (Sunday, June 21|Monday, June 22) at \d+:00/);
    expect(codex.textContent).toContain("60% of its current five hours is left.");
    expect(codex.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("2");
  });

  it("says so when the figure is from today", async () => {
    await open();
    expect(plan("Claude").textContent).toContain("30% of this week's plan used, recorded today.");
  });

  it("is said to be unknown in the gap's words, with no bar, for the AI that builds", async () => {
    await open(real());
    expect(main().querySelector("h2")!.textContent).toBe("Claude");
    expect(plan("Claude").textContent).toBe(`ClaudeConnected. Used for builds.${UNKNOWN}`);
    expect(plan("Claude").querySelector('[role="progressbar"], .nx-share')).toBeNull();
    expect(main().textContent!.split(UNKNOWN)).toHaveLength(2);
  });

  it("is split by project only when that is recorded", async () => {
    await open();
    expect(main().querySelector(".nx-share")).toBeNull();
    await drawn.close();
    await open({
      ...fixture,
      nodes: [
        ...fixture.nodes, { id: "u1", kind: "use", label: "This one", share: 0.12 },
        { id: "u2", kind: "use", label: "Outside n-dx", share: 0.1 },
      ],
      edges: [
        ...fixture.edges, { kind: "use-of", from: "u1", to: "claude" }, { kind: "use-by", from: "u1", to: "trailnotes" },
        { kind: "use-of", from: "u2", to: "claude" },
      ],
    });
    expect([...plan("Claude").querySelectorAll("li")].map((l) => l.textContent)).toEqual([
      "trailnotes 12%", "Outside n-dx 10%", "Everything else 8%",
    ]);
  });

  it("says that new builds wait once it is used up", async () => {
    await open(changed("claude", { used: 1 }));
    const sub = main().querySelector(".nx-sub")!.textContent;
    expect(sub).toMatch(/^Your Claude plan is used up\. New builds wait until it starts again on /);
  });

  it("guesses no pace, no room for more builds and no cost of one", async () => {
    for (const state of [fixture, real()]) {
      await open(state);
      expect(main().textContent).not.toMatch(/pace|room for|runs out|per build|outside n-dx/i);
      await drawn.close();
    }
    await open();
  });
});

describe("an AI that can't work now", () => {
  it.each([
    ["signed out", {}, "Signed out."], ["not here", {}, "Not on this computer."], ["at its limit", {}, "At its limit."],
    ["at its limit", { until: "Monday at 9:00 am" }, "At its limit. It can be used again at Monday at 9:00 am."],
  ])("is said to be %s", async (state, more, said) => {
    await open(changed("codex", { state, ...more }));
    expect(plan("Codex").querySelector("header p")!.textContent).toBe(said);
  });
});

describe("the weekly limit", () => {
  it("is not there unless this server can set it", async () => {
    await open(changed("trailnotes", { atMost: 0.6 }));
    expect(main().textContent).not.toMatch(/limit/i);
    expect(main().querySelector("select")).toBeNull();
  });

  it("can be set, and is said once the project has it", async () => {
    await open({ ...fixture, can: ["limit-week"] });
    expect(plan("Weekly limit").textContent).toContain("trailnotes may use whatever is left of the plan.");
    await act(async () => {
      const select = main().querySelector("select")!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "60");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await drawn.press("Set it");
    expect(drawn.server.asked.at(-2)!.body ?? drawn.server.asked.at(-1)!.body).toEqual({ most: 0.6 });
    expect(plan("Weekly limit").textContent).toContain("trailnotes may use up to 60% of a week's plan.");
  });
});

describe("usage without its records", () => {
  it("says what could not be read, and shows no share", async () => {
    const gaps: AppGap[] = [
      { about: "computer", said: "The AIs on this computer could not be looked for." }, usage(UNKNOWN),
      { about: "computer", said: "The copies of this project on this computer could not be looked for." },
    ];
    const kept = fixture.nodes.filter((n) => n.kind !== "assistant"), here = new Set(kept.map((n) => n.id));
    await open({ ...fixture, nodes: kept, edges: fixture.edges.filter((e) => here.has(e.from) && here.has(e.to)), gaps });
    expect(main().textContent).toContain(UNKNOWN);
    expect(main().textContent).toContain("The AIs on this computer could not be looked for.");
    expect(main().textContent).not.toContain("copies");
    expect(main().textContent).not.toContain("%");
  });
});

it.each(["/health", "/usage", "/computer"])("shows no dollar amount on %s", async (path) => {
  for (const state of [fixture, real()]) {
    await open({ ...state, can: ["limit-week", "fix-finding"] }, path);
    expect(main().textContent).not.toMatch(/[$€£]|\bdollars?\b|\bcosts?\b|\btokens?\b/i);
    await drawn.close();
  }
  await open();
});

it("gives everything on Usage a name a screen reader can say", async () => {
  await open({ ...real(), can: ["limit-week"] });
  const { violations } = await axe.run(drawn.page, { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
});
