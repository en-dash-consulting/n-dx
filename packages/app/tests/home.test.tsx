// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { AppNode, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, drawOver, type Drawn } from "./draw.js";
import { fakeServer, type FakeHub } from "./fake/server.js";

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState = fixture, path = "/", remembered = {}) => (drawn = await draw(state, path, remembered));
const column = (name: string) => drawn.page.querySelector(`main section[aria-label="${name}"]`)!;
const cards = (name: string) => [...column(name).querySelectorAll("article")];
const sidebar = () => drawn.page.querySelector(".nx-side")!;
const main = () => drawn.page.querySelector("main")!;
const heading = () => main().querySelector("h1")!.textContent;

const LONG = "Say what the weather was like at the start, in the middle and at the end of a walk";
const LINES = Array.from({ length: 40 }, (_, i) => `Finish line number ${i + 1} is so`);
const long = { label: LONG, done: LINES.join("\n") };
/** Every request with a name of over 80 characters and 40 finish lines. */
const longest: AppState = {
  ...fixture, nodes: fixture.nodes.map((n) => (n.kind === "request" ? { ...n, ...long, label: `${n.label}. ${LONG}` } : n)),
};
/** The fixture with nothing asked for. */
const empty: AppState = {
  ...fixture, more: {}, edges: [],
  nodes: fixture.nodes.filter((n) => ["project", "part"].includes(n.kind)).map((n) => ({ ...n, firstKept: undefined }) as AppNode),
};
const kept = (n: number) => Array.from({ length: n }, (_, i): AppNode => (
  {
    id: `kept-${i}`, kind: "request", label: `Kept number ${i}`, stage: "kept", order: 100 + i,
    keptOn: `2026-05-${String(1 + (i % 28)).padStart(2, "0")}`,
  }
));

describe("a card on Home", () => {
  it("shows one finish line, the first, however many it has", async () => {
    await open(longest);
    const all = [...main().querySelectorAll("article")];
    expect(all.length).toBeGreaterThan(5);
    for (const card of all) {
      const said = card.textContent!.match(/Finish line number \d+ is so/g) ?? [];
      expect(said, card.textContent!).toEqual(card.textContent!.includes("Should a link stop") ? [] : [LINES[0]]);
    }
  });

  it.each([["with nothing offered", []], ["with every act offered", fixture.can]])("is one link to its request, %s", async (_, can) => {
    await open(changed("export", { trouble: "It stopped" }, { ...fixture, can }));
    const to = [...main().querySelectorAll("article")].map((card) => [...card.querySelectorAll("a")].map((a) => a.getAttribute("href")));
    expect(to).toEqual([
      ["/ask/sharing"], ["/building/export"], ["/requests/search"], ["/result/distance"],
      ["/building/photos"], ["/result/weather"], ["/result/sign-in"],
    ]);
    for (const card of main().querySelectorAll("article")) expect(card.querySelector("a button, button a")).toBeNull();
  });

  it("opens a request nobody built on its own page", async () => {
    const { follow } = await open({ ...fixture, can: [] });
    await follow("Search the logbook");
    expect(heading()).toBe("Search the logbook");
  });

  it("offers no build for one that waits for another", async () => {
    const { buttons } = await open({ ...fixture, edges: [...fixture.edges, { kind: "after", from: "search", to: "photos" }] });
    expect(buttons()).not.toContain("Build it: Search the logbook");
    expect(column("Ideas").textContent).toContain("waits for another");
  });
});

describe("the columns", () => {
  it("list what was kept with the newest first, and the day in place of saying kept three times", async () => {
    await open();
    expect(cards("Done").map((c) => c.textContent)).toEqual([
      "Weather on the dayA walk says what the weather wasyesterday", "Sign in with a codeA code by mail signs a member inlast week",
    ]);
  });

  it("list the build that began last first", async () => {
    const second: AppState = {
      ...changed("search", { stage: "building" }),
      nodes: [...changed("search", { stage: "building" }).nodes,
        { id: "search-run", kind: "run", label: "Build", state: "working", startedAt: "2026-06-17T09:39:00Z" }],
      edges: [...fixture.edges, { kind: "run-of", from: "search-run", to: "search" }],
    };
    await open(second);
    const names = cards("Building").map((c) => c.querySelector("h3")!.textContent);
    expect(names).toEqual(["Distance in miles", "Search the logbook", "Photos on a walk"]);
  });

  it("say how many can be built, how many the list can show, and the older ones apart", async () => {
    await open({ ...fixture, nodes: [...fixture.nodes, ...kept(197)], more: { request: 1696 } });
    expect(column("Ideas").querySelector("header p")!.textContent).toBe("2 are ready to build.");
    expect(column("Done").querySelector("h2")!.textContent).toBe("Done1,895");
    const footer = column("Done").querySelector("footer")!;
    expect(footer.querySelector("a")!.textContent).toBe("See all 199");
    expect(footer.querySelector("span")!.textContent).toBe("1,696 older ones aren't listed.");
  });

  it("say what to do next when they are empty, and only what can be done here", async () => {
    await open(empty);
    expect(heading()).toBe("What should your first change be?");
    expect(column("Building").textContent).toContain("Nothing is being built. Ask for something new.");
    await drawn.close();
    await open({ ...empty, can: [] });
    expect(column("Building").textContent).toContain("A build shows up here while it runs.");
    expect(main().textContent).not.toMatch(/ask for|pick an idea/i);
  });
});

describe("what could not be read", () => {
  it("is said on Home for the plan and the builds, and where it would be for the rest", async () => {
    const gap = (about: AppState["gaps"][number]["about"]) => ({ about, said: `No ${about} here.` });
    await open({ ...fixture, gaps: [gap("usage"), gap("code"), gap("computer"), gap("logs"), gap("history")] });
    expect(main().querySelectorAll('[role="note"]')).toHaveLength(0);
    drawn.server.change({ gaps: [gap("plan"), gap("runs"), gap("code")] });
    await drawn.look();
    expect([...main().querySelectorAll('[role="note"]')].map((n) => n.textContent)).toEqual(["No plan here.", "No runs here."]);
  });
});

describe("Needs you", () => {
  /** Nothing to try, to answer or to sign in to. */
  const calm: AppState = {
    ...fixture, nodes: fixture.nodes.filter((n) => !["distance", "distance-1", "sharing", "codex"].includes(n.id)),
    edges: fixture.edges.filter((e) => !["distance", "distance-1", "sharing", "codex"].some((id) => id === e.from || id === e.to)),
  };

  it("is nowhere when nothing waits, and is not offered as a section", async () => {
    const { press } = await open(calm);
    await press("Add a section");
    expect(drawn.page.textContent).not.toContain("Needs you");
  });

  it("opens each thing where it is settled", async () => {
    await open(changed("export", { trouble: "It stopped" }));
    expect([...sidebar().querySelectorAll(".nx-need")].map((n) => n.getAttribute("href"))).toEqual([
      "/result/distance", "/ask/sharing", "/building/export", "/usage",
    ]);
  });

  it.each(["The AI reached its plan's limit, so the build stopped.", "The AI reached its plan's limit, so the build stopped"])(
    "names the request and says the trouble once, with one period: %s", async (trouble) => {
      const state = changed("export", { trouble, troubleWhy: "Nothing is wrong with the request." }, calm);
      await open(state);
      const strip = main().querySelector('section[aria-label="Needs you"] p')!;
      expect(strip.textContent).toBe("Print a year of walks. The AI reached its plan's limit, so the build stopped.");
      expect(strip.querySelector("b")!.textContent).toBe("Print a year of walks.");
      expect(sidebar().querySelector(".nx-need b")!.textContent).toBe("Print a year of walks");
      expect(drawn.page.textContent).not.toMatch(/\.\.(?!\.)/);
    });

  it("says something in the corner only when it begins to wait, and stops once its page was opened", async () => {
    await open();
    const notices = () => [...drawn.page.querySelectorAll(".nx-notices article b")].map((b) => b.textContent);
    expect(notices()).toEqual([]);
    drawn.server.change(changed("photos", { stage: "trying" }));
    await drawn.look();
    expect(notices()).toEqual(["Photos on a walk is ready to try"]);
    await drawn.follow("Photos on a walk is ready to tryTry it, then keep it or undo it.");
    expect(heading()).toBe("Photos on a walk is ready to try");
    expect(notices()).toEqual([]);
    await drawn.follow("Home");
    expect(notices()).toEqual([]);
  });

  it("can be put off without going away", async () => {
    await open();
    drawn.server.change(changed("photos", { stage: "trying" }));
    await drawn.look();
    await drawn.press("Not now");
    expect(drawn.page.querySelector(".nx-notices article")).toBeNull();
    expect(sidebar().textContent).toContain("Photos on a walk is ready to try");
  });

  it("calls nothing news that was only waiting to be read", async () => {
    await open({ ...calm, gaps: [{ about: "runs", said: "The builds can't be read." }] });
    drawn.server.change({ ...fixture });
    await drawn.look();
    expect(sidebar().textContent).toContain("Distance in miles is ready to try");
    expect(drawn.page.querySelector(".nx-notices article")).toBeNull();
  });
});

describe("the page of a request", () => {
  const text = () => main().textContent!;

  it("shows what is recorded in plain words, and leaves no label for what isn't", async () => {
    const state = changed("export", { plain: "A page to print, with every walk of the year.", done: LINES.join("\n"), holder: "Sam" });
    await open({ ...state, nodes: [...state.nodes, { id: "export-1", kind: "step", label: "Lay the page out", state: "next", order: 0 }],
      edges: [...state.edges, { kind: "step-of", from: "export-1", to: "export" }] }, "/requests/export");
    expect(heading()).toBe("Print a year of walks");
    for (const said of ["A page to print, with every walk of the year.", "Logbook", "Sam", "Lay the page out", LINES[2]!]) {
      expect(text()).toContain(said);
    }
    expect(text()).not.toContain(LINES[3]!);
    expect(text()).not.toMatch(/Not permitted|Waits for|Place in line|Order|Trouble|undefined/);
    await drawn.press("Show all 40");
    expect(text()).toContain(LINES[39]!);
  });

  it("has nothing but a name for a request that has nothing else", async () => {
    const bare: AppNode = { id: "bare", kind: "request", label: "Bare", stage: "idea" };
    await open({ ...empty, can: [], nodes: [...empty.nodes, bare] }, "/requests/bare");
    expect(main().querySelectorAll("dl, h2, .nx-btn")).toHaveLength(0);
  });

  it("shows the first steps that are left of many, and the rest on a press", async () => {
    const step = (i: number): AppNode => ({ id: `s${i}`, kind: "step", label: `Step ${i}`, order: i, state: i < 40 ? "done" : "next" });
    const ids = Array.from({ length: 49 }, (_, i) => i + 1);
    await open({
      ...fixture, nodes: [...fixture.nodes, ...ids.map(step)],
      edges: [...fixture.edges, ...ids.map((i) => ({ kind: "step-of" as const, from: `s${i}`, to: "export" }))],
    }, "/requests/export");
    const steps = () => [...main().querySelectorAll("ol.nx-lines li")].map((li) => li.textContent);
    expect(main().textContent).toContain("49 steps, 39 done");
    expect(steps()).toEqual(["40Step 40", "41Step 41", "42Step 42", "43Step 43", "44Step 44", "45Step 45"]);
    await drawn.press("Show all 49");
    expect(steps()).toHaveLength(49);
    expect(steps()[0]).toBe("Step 1, done");
  });

  it("is filed under what changed once it was kept", async () => {
    await open(fixture, "/requests/weather");
    expect(main().querySelector(".nx-trail")!.textContent).toBe("Home/What changed/Weather on the day");
  });

  it("offers only the acts this server can do", async () => {
    const { buttons } = await open(fixture, "/requests/export");
    expect(buttons()).toEqual(["Build it"]);
    drawn.server.change({ can: ["build-now", "build-sooner"] });
    await drawn.look();
    expect(buttons()).toEqual(["Build it", "Build it sooner"]);
    drawn.server.change({ can: [] });
    await drawn.look();
    expect(buttons()).toEqual([]);
  });

  it("names what it waits for, with a link to it", async () => {
    await open({ ...fixture, edges: [...fixture.edges, { kind: "after", from: "search", to: "photos" }] }, "/requests/search");
    expect(main().querySelector("dl a[href='/building/photos']")!.textContent).toBe("Photos on a walk");
  });

  it("says so when the request isn't in the answer", async () => {
    await open(fixture, "/requests/long-gone");
    expect(heading()).toBe("This request isn't here");
  });

  it.each([
    ["distance", "Distance in miles", "Distance in miles is ready to try"], ["weather", "Weather on the day", "Weather on the day"],
  ])(
    "is not what Find opens once it was built: %s leads to its result, as on Home", async (id, label, title) => {
      await open(fixture, `/search?q=${encodeURIComponent(label)}`);
      const hits = () => [...main().querySelectorAll<HTMLAnchorElement>('[data-testid="search-hit"] a')];
      const hit = hits().find((a) => a.getAttribute("href") === `/result/${id}`)!;
      await act(async () => hit.click());
      expect(heading()).toBe(title);
      expect(main().querySelector(`a[href="/requests/${id}"]`)!.textContent).toBe("See what was asked for");
      await drawn.close();
      await open();
      expect(main().querySelector(`article a[href="/result/${id}"]`)).not.toBeNull();
    });

  it("is what Find opens before that", async () => {
    await open(fixture, "/search?q=year%20of%20walks");
    expect([...main().querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain("/requests/export");
  });
});

describe("the list of projects", () => {
  const HUB: FakeHub = {
    projects: [["trail", "trailnotes", "healthy"], ["kites", "Kite club", "healthy"], ["old one", "Old one", "stopped"]]
      .map(([id, name, state]) => ({ id: id!, name: name!, status: { state: state! } })),
    entries: [{ projectId: "kites" }, { projectId: "kites" }, { projectId: "trail" }],
  };
  const section = () => [...sidebar().querySelectorAll("section")].find((s) => s.textContent!.startsWith("Projects"))!;
  const rows = () => section().querySelectorAll(".nx-row");
  const behind = async (hub: FakeHub | undefined, project: string) => {
    const server = fakeServer();
    server.hub = hub;
    drawn = await drawOver(server, "/", {}, project);
    await drawn.look();
  };

  it("has the hub's other projects, each with what the hub knows and a link to its own pages", async () => {
    await behind(HUB, "/p/trail");
    expect([...rows()].map((r) => [r.textContent, r.getAttribute("href")])).toEqual([
      ["trailnotes1 building3", "/"], ["Kite clubOpen · 2 builds waiting", "/p/kites/app/"], ["Old oneNot open", "/p/old%20one/app/"],
    ]);
  });

  it.each([
    ["without a hub", undefined], ["when the address can't say which one this is", HUB],
  ])("has only this project %s", async (_, hub) => {
    await behind(hub, "");
    expect(rows()).toHaveLength(1);
  });
});

describe("the line that leads to a first change", () => {
  const line = () => main().querySelector('section[aria-label="Your first change"]');
  const first: AppState = {
    ...fixture, more: {},
    nodes: fixture.nodes.filter((n) => n["stage"] !== "kept").map((n) => ({ ...n, firstKept: undefined }) as AppNode),
  };
  first.edges = fixture.edges.filter((e) => [e.from, e.to].every((id) => first.nodes.some((n) => n.id === id)));

  it("follows the records until something was kept", async () => {
    await open(first);
    expect(line()!.textContent).toContain("“Distance in miles” is built and waiting for you.");
    await act(async () => void await drawn.live.send("keep", { id: "distance" }));
    expect(line()).toBeNull();
  });

  /** Nothing is built or being built, so the next thing is to build one. */
  const ideas: AppState = {
    ...first, nodes: first.nodes.filter((n) => n.kind !== "request" || n["stage"] === "ready" || n["stage"] === "idea"),
  };
  ideas.edges = first.edges.filter((e) => [e.from, e.to].every((id) => ideas.nodes.some((n) => n.id === id)));
  const said = () => [line()!.querySelector("p")!.textContent, line()!.querySelector("a")?.getAttribute("href")];

  it.each([
    ["/pending", "Pick an idea to build."], ["/requests/search", "Build it when you're ready."],
  ])("has no button that leads away from where a request can be built: %s", async (path, words) => {
    await open(ideas, path);
    expect(drawn.buttons().some((b) => b.startsWith("Build it"))).toBe(true);
    expect(said()).toEqual([words, undefined]);
  });

  it("has none on the page of a build that failed and can be built again", async () => {
    await open(changed("search", { trouble: "It stopped" }, ideas), "/building/search");
    expect(said()).toEqual(["Build it when you're ready.", undefined]);
  });

  it("leads to the ideas from anywhere else, also from a request that can't be built yet", async () => {
    await open(ideas, "/about");
    expect(said()).toEqual(["Pick an idea to build.", "/"]);
    await drawn.close();
    await open(ideas, "/requests/sharing");
    expect(said()).toEqual(["Pick an idea to build.", "/"]);
  });

  it("begins with asking on a project with nothing in it", async () => {
    await open({ ...empty, can: ["read", "save", "build-now"] });
    expect(said()).toEqual(["Say what you want, in your own words.", undefined]);
  });

  /** The only thing that was asked for, and its build was stopped. */
  const others = ideas.nodes.filter((n) => n.kind === "request" && n.id !== "search").map((n) => n.id);
  const halted = (fields = {}): AppState => changed("search", { stage: "out", outWas: "building", ...fields }, {
    ...ideas, nodes: ideas.nodes.filter((n) => !others.includes(n.id)),
    edges: ideas.edges.filter((e) => !others.includes(e.from) && !others.includes(e.to)),
  });
  const now = () => line()!.querySelector('[aria-current="step"] span')!.textContent;

  it.each(["/requests/search", "/building/search", "/result/search"])("stays at the build when that was stopped: %s", async (path) => {
    await open(halted(), path);
    expect(drawn.buttons()).toContain("Carry on");
    expect([now(), ...said()]).toEqual(["Build", "It was stopped. You can carry on with it.", undefined]);
  });

  it.each(["/", "/pending", "/about"])("leads to the one that was stopped from any other page: %s", async (path) => {
    await open(halted(), path);
    expect([now(), ...said()]).toEqual(["Build", "“Search the logbook” was stopped. You can carry on with it.", "/requests/search"]);
    expect(line()!.querySelector("a")!.textContent).toBe("Look at it");
  });

  it("speaks of carrying on only where that can be pressed", async () => {
    const left = { trouble: "What it had done is still in the folder.", stillInFolder: true };
    await open(halted(left), "/requests/search");
    const line = "It can carry on once what it had done is set aside.";
    expect(said()[0]).toBe(`It was stopped. ${line}`);
    expect(main().textContent!.split(line)).toHaveLength(3);
    for (const state of [halted({ elsewhere: true }), { ...halted(), can: fixture.can.filter((name) => name !== "carry-on") }]) {
      await drawn.close();
      await open(state, "/requests/search");
      expect(drawn.buttons()).not.toContain("Carry on");
      expect(said()[0]).toBe("It was stopped.");
    }
  });

  it("speaks of an idea that can be built first, and not of one that was built and undone", async () => {
    const other: AppNode = { id: "other", kind: "request", label: "Another one", stage: "out", outWas: "building", order: 99 };
    await open({ ...ideas, nodes: [...ideas.nodes, other] }, "/about");
    expect(said()).toEqual(["Pick an idea to build.", "/"]);
    await drawn.close();
    await open(halted({ outWas: "trying" }), "/about");
    expect(said()).toEqual(["Say what you want, in your own words.", "/"]);
  });

  it("is not drawn where nothing can be built, or once it was put away", async () => {
    await open({ ...first, can: [] });
    expect(line()).toBeNull();
    drawn.server.change({ can: ["build-now"] });
    await drawn.look();
    await drawn.press("Hide these steps");
    expect(line()).toBeNull();
  });
});
