// @vitest-environment jsdom
import "./browser.js";
import { pluralSlug } from "@graview/pages";
import { join } from "node:path";
import type { Browser } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOKS, PAGES } from "../scripts/browser/pages.js";
import { lookAt, noteControls, stillUnreached } from "../scripts/browser/probe.js";
import { named, verdict, wrongIn, wrongWith, type Seen } from "../scripts/browser/problems.js";
import { openAll, run } from "../scripts/browser/run.js";
import { answerFrom, MOUNT } from "../scripts/browser/site.js";
import { schema } from "../src/domain/schema.js";
import { fixture } from "../src/source/fixture.js";
import { LATER, pages } from "../src/ui/pages.js";
import { draw } from "./draw.js";
import { fakeServer } from "./fake/server.js";

/* What the browser check does that needs no browser. The check itself is `pnpm --filter @n-dx/app browser`. */

const PACKAGE = join(import.meta.dirname, "..");
const fine: Seen = { mains: 1, headings: 1, sideways: [], empty: false, violations: [], unreached: [] };

afterEach(() => { vi.restoreAllMocks(); });

describe("the pages it opens", () => {
  it("are the ones that are drawn, no more and no fewer", () => {
    const registry = pages();
    const own = registry.routes().map((r) => r.path).filter((path) => !(path in LATER));
    const ofKinds = registry.all().map(({ kind, page }) => `/${pluralSlug(schema, kind)}${page === "record" ? "/:id" : ""}`);
    expect(registry.lookupSurface("home")).toBeDefined();
    expect([...new Set(PAGES.map((p) => p.route))].sort()).toEqual(["/", ...own, ...ofKinds].sort());
  });

  it("have a name each, at an address of their route", () => {
    expect(new Set(PAGES.map((p) => p.name)).size).toBe(PAGES.length);
    for (const { route, path } of PAGES) {
      expect(path.split("?")[0], path).toMatch(new RegExp(`^${route.replace(/:\w+/g, "[^/]+")}$`));
    }
  });

  it.each(PAGES.filter((p) => !p.over))("$name is about a record the invented project has", async ({ path }) => {
    const { page, close } = await draw(fixture, path);
    expect(page.querySelector("h1")!.textContent).not.toMatch(/isn't here/);
    await close();
  });

  it("are opened at both sizes, in both looks", () => {
    expect(LOOKS.map((look) => named("Home", look))).toEqual([
      "Home, 1360x900, dark", "Home, 1360x900, light", "Home, 930x700, dark", "Home, 930x700, light",
    ]);
  });
});

describe("what it calls a problem", () => {
  it("is nothing on a page that is fine", () => {
    expect(wrongWith(fine)).toEqual([]);
    expect(wrongIn({ errors: [], console: [], requests: [] })).toEqual([]);
  });

  it.each<[Partial<Seen>, string]>([
    [{ mains: 0 }, "0 visible main areas, not one"],
    [{ headings: 2 }, "2 visible h1 headings, not one"],
    [{ sideways: ["its main area"] }, "its main area scrolls sideways"],
    [{ empty: true }, "its main area is empty"],
    [{ violations: [{ id: "label", help: "Fields must have labels", where: ["#ask"] }] }, "axe label: Fields must have labels (#ask)"],
    [{ unreached: ['"Ask" (button)'] }, 'Tab never reaches "Ask" (button)'],
  ])("%j", (change, said) => expect(wrongWith({ ...fine, ...change })).toEqual([said]));

  it("is an error, a line on the console and a request that failed", () => {
    expect(wrongIn({ errors: ["no store"], console: ["bad key"], requests: ["GET /x, 404"] }))
      .toEqual(["threw: no store", "an error on the console: bad key", "a request failed: GET /x, 404"]);
  });
});

describe("what it asks inside a page", () => {
  // jsdom lays nothing out: here everything that isn't `hidden` is there, at one size.
  beforeEach(() => {
    Element.prototype.checkVisibility = function visible() { return this.isConnected && !this.closest("[hidden]"); };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 10, height: 10 } as DOMRect);
  });
  afterEach(() => { document.body.innerHTML = ""; });

  it("keeps the names of the controls the keyboard has not come to", () => {
    document.body.innerHTML = `<a href="/x">Reached</a><button>Missed</button><button disabled>Off</button>
      <figure aria-hidden="true"><a href="/y" tabindex="-1">Picture</a></figure><h2 tabindex="-1">Heading</h2>`;
    expect(noteControls()).toBe(2);
    document.querySelector("a")!.focus();
    expect(stillUnreached()).toEqual(['"Missed" (button)']);
  });

  it("finds a page empty that has only its heading and the way there", () => {
    document.body.innerHTML = "<main><nav>Home</nav><h1>Usage</h1></main>";
    expect(lookAt()).toEqual({ mains: 1, headings: 1, sideways: [], empty: true });
    document.body.innerHTML = "<main hidden><h1>Home</h1></main><main><h1>Guide</h1><p>How can I help?</p></main>";
    expect(lookAt()).toEqual({ mains: 1, headings: 1, sideways: [], empty: false });
  });
});

describe("the site it serves", () => {
  it("links the built files from where each page is", async () => {
    const answer = answerFrom(join(PACKAGE, "dist"), fakeServer());
    for (const { path } of PAGES) {
      const address = new URL(`http://site${MOUNT}${path}`), html = await (await answer(address.pathname)).text();
      const files = [...html.matchAll(/(?:src|href)="([^":]+)"/g)].map((m) => new URL(m[1]!, address).pathname);
      expect(files.length, path).toBeGreaterThan(0);
      for (const file of files) expect((await answer(file)).status, file).toBe(200);
    }
  });

  it("answers for the project, and for nothing at the site's root", async () => {
    const answer = answerFrom(join(PACKAGE, "dist"), fakeServer());
    expect(await (await answer("/p/trailnotes/api/app/state")).json()).toMatchObject({ contract: 1 });
    // What an address that is not relative to the page would ask for.
    for (const path of ["/api/app/state", "/assets/index.js", "/requests/search"]) expect((await answer(path)).status, path).toBe(404);
  });
});

describe("the command", () => {
  it("fails with a problem, and when nothing was opened", () => {
    expect(verdict(57, 0).code).toBe(0);
    expect(verdict(57, 1)).toEqual({ said: "browser: 1 problem.", code: 1 });
    expect(verdict(0, 0).code).toBe(1);
  });

  it("fails without a build, and says so", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run({ root: join(PACKAGE, "tests") })).toBe(1);
    expect(said.mock.calls.join()).toContain("there is no build");
  });

  it("goes on past a page that can't be opened, names each one and fails", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const context = { newPage: () => Promise.reject(new Error("the page crashed\nits log")), close: async () => undefined };
    const browser = { newContext: async () => context } as unknown as Browser;
    expect(await openAll(browser, "http://site", fakeServer())).toBe(1);
    const lines = said.mock.calls.map(([line]) => line as string);
    expect(lines).toContain("✗ Usage, 930x700, light: the check could not go on: the page crashed");
    expect(lines.filter((line) => line.startsWith("✗ Usage,"))).toHaveLength(LOOKS.length);
  });
});
