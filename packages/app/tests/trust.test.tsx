// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHANGES_ACCEPT_PATH, CHANGES_PATH, TRUST_ACCEPT_PATH, TRUST_PATH } from "../src/source/trust.js";
import { drawOver, gate, named, type Drawn } from "./draw.js";
import { fakeServer, type FakeServer } from "./fake/server.js";
import { BYPASS, FOUR, LONG, NEW_KIND, RAW } from "./fake/trust.js";
import { enter, pressKey, tabTo } from "./keyboard.js";

const ALLOW = "Allow this project", WHILE = "These settings changed while you were reading.";
let drawn: Drawn, server: FakeServer;
beforeEach(() => {
  server = fakeServer();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  await drawn.close();
  vi.restoreAllMocks();
});
const open = async (path = "/trust") => (drawn = await drawOver(server, path));
const main = () => drawn.page.querySelector("main")!;
const said = () => main().textContent!;
const heading = () => main().querySelector("h1")!.textContent;
const alert = () => main().querySelector('[role="alert"]')?.textContent;
const posts = () => server.asked.filter((a) => a.method === "POST").map(({ path, body }) => ({ path, body }));
/** Opens a request, is refused, and goes where the refusal leads. */
async function fromBuild() {
  const ways = [{ label: "See them", open: "/trust" }];
  server.replies["build-now"] = { ok: false, said: "Look at its settings first.", needs: "trust", ways };
  await open("/requests/search");
  await drawn.press("Build it");
  await drawn.follow("See them");
  server.asked.length = 0;
}
const isBack = () => expect(heading()).toBe("Search the logbook");

describe("what the project may do", () => {
  it("is said in plain words for each finding, the most serious first", async () => {
    await open();
    expect(heading()).toBe("What your project may do");
    expect([...main().querySelectorAll(".nx-wider > li p")].map((p) => p.textContent)).toEqual([
      "This project brings tools the AI can start or connect to: maps: npx -y trail-maps",
      "The AI can run programs it normally can't: docker, terraform",
      "The AI may do 43 things without asking first.",
      "Builds run with less checking: 110 requests or steps came with settings for it. "
      + "Of those, all skip the project's tests and 2 let the AI change files without asking first.",
    ]);
    expect(said()).toContain("n-dx won't build here until this is allowed. The rest of the app works as before.");
    expect(said()).toContain("This is for this folder on this computer, until these settings change.");
  });

  it("has a finding's own words and values behind Details, the first five and then all", async () => {
    await open();
    expect(said()).not.toContain(FOUR[1]!.message);
    const details = [...main().querySelectorAll("button")].filter((b) => named(b) === "Details");
    await act(async () => details.at(-1)!.click());
    expect(said()).toContain(FOUR[1]!.message);
    expect(main().querySelectorAll(".nx-raw li")).toHaveLength(5);
    await drawn.press("Show all 110");
    expect(main().querySelectorAll(".nx-raw li")).toHaveLength(110);
  });

  it("says so when it has no words for a finding, with its details open", async () => {
    server.trust.change({ findings: [NEW_KIND] });
    await open();
    expect(said()).toContain("Something else is wider than normal.");
    expect(said()).toContain(NEW_KIND.message);
    expect(main().querySelector(".nx-raw li")!.textContent).toBe("attic");
  });

  it("is shown as text and nothing else, however the project wrote it", async () => {
    const values = ["<img src=x onerror=alert(1)>", "[free](https://evil.example)", "a‮b\u001Bc"];
    server.trust.change({ findings: [{ code: "commands-added", severity: "warning", message: "Allows ⁦it", values }] });
    await open();
    await drawn.press("Details");
    expect(main().querySelectorAll("img, .nx-wider a")).toHaveLength(0);
    for (const text of [values[0]!, values[1]!, "a\\u202eb\\x1bc", "Allows \\u2066it"]) expect(said()).toContain(text);
    expect(said()).not.toMatch(/[‮⁦\u001B]/);
  });

  it("keeps a long name whole", async () => {
    server.trust.change({ findings: [LONG] });
    await open();
    expect(LONG.values[0]!.length).toBeGreaterThan(200);
    expect(said()).toContain(LONG.values[0]!.split(" = ")[1]!);
  });

  it("says when it was allowed before, and doesn't guess what is different", async () => {
    server.trust.change({ allowed: "an older one" });
    await open();
    expect(said()).toContain("You allowed this project on June 12. Its settings are different now.");
    expect(said()).toContain("What is different about them wasn't recorded.");
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back", ALLOW]);
  });

  it("offers only the way back when it is allowed, or when nothing is wider than normal", async () => {
    server.trust.allowed();
    await open();
    expect(said()).toContain("You allowed this project on June 12.");
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back"]);
    await drawn.close();
    server.trust.change({ findings: [], allowed: undefined });
    await open();
    expect(said()).toContain("Nothing in this project's settings is wider than normal");
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back"]);
  });

  it.each<[string, () => Response]>([
    ["is no answer of its kind", () => Response.json({})], ["is an error", () => Response.json(RAW, { status: 500 })],
    ["names nothing though something is wider", () => Response.json({ state: "untrusted", digest: "d", findings: [] })],
    ["is no JSON", () => new Response("<html>")],
  ])("can't be allowed when the answer %s", async (_what, answer) => {
    server.trust.instead[TRUST_PATH] = answer;
    await open();
    expect(said()).toContain("can't be read right now");
    expect(said()).not.toContain("pid");
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back", "Try again"]);
    server.trust.instead = {};
    await drawn.press("Try again");
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back", ALLOW]);
    expect(posts()).toEqual([]);
  });

  it("gives everything a name a screen reader can say", async () => {
    server.trust.change({ findings: [...FOUR, NEW_KIND] });
    await open();
    const { violations } = await axe.run(main(), { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`)).toEqual([]);
  });
});

describe("allowing it", () => {
  it("is done by nothing but its button: not by opening the page, Enter on its heading, Details, the Guide or going back", async () => {
    await fromBuild();
    expect(main().querySelector("h1")!.contains(document.activeElement)).toBe(true);
    await enter();
    await pressKey("Details");
    await drawn.press("Guide");
    await tabTo(ALLOW);
    await drawn.look();
    await drawn.press("Go back");
    isBack();
    expect(posts()).toEqual([]);
    expect(server.trust.recorded).toEqual([]);
  });

  it("puts the keyboard on the heading when the page is opened by its address", async () => {
    await open();
    expect(main().querySelector("h1")!.contains(document.activeElement)).toBe(true);
    await drawn.press("Go back");
    expect(heading()).toBe("What do you want to build or change?");
  });

  it("sends the digest that was shown, goes back, and starts nothing", async () => {
    await fromBuild();
    await pressKey(ALLOW);
    isBack();
    expect(posts()).toEqual([{ path: TRUST_ACCEPT_PATH, body: { digest: "digest-1" } }]);
  });

  it("can't be pressed before the list is there, nor twice", async () => {
    const list = gate(), reply = gate();
    server.before = (one) => (one.path === TRUST_PATH ? list.opened : one.path === TRUST_ACCEPT_PATH ? reply.opened : Promise.resolve());
    await open();
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back"]);
    await act(async () => list.open());
    await drawn.press(ALLOW);
    await drawn.press("Allowing…");
    expect(posts()).toHaveLength(1);
    await act(async () => reply.open());
  });

  it("moves nobody who left before the reply came", async () => {
    const reply = gate();
    await fromBuild();
    server.before = (one) => (one.path === TRUST_ACCEPT_PATH ? reply.opened : Promise.resolve());
    await drawn.press(ALLOW);
    await drawn.follow("Pending work");
    await act(async () => reply.open());
    expect(heading()).toBe("Pending work");
  });

  it("records nothing when the settings changed meanwhile, and shows the new ones", async () => {
    await fromBuild();
    server.trust.change({ findings: [BYPASS] });
    await pressKey(ALLOW);
    expect(posts()).toEqual([{ path: TRUST_ACCEPT_PATH, body: { digest: "digest-1" } }]);
    expect(server.trust.recorded).toEqual([]);
    expect(alert()).toContain(WHILE);
    expect(said()).toContain("The AI never asks before it acts.");
    expect(said()).not.toContain("docker");
    // The keyboard is not on the new button, so a key that is held down can't press it.
    expect(document.activeElement!.closest("h1")).not.toBeNull();
    await pressKey(ALLOW);
    expect(server.trust.recorded).toEqual([{ digest: "digest-2" }]);
    isBack();
  });

  it("takes no second click of a double one", async () => {
    await open();
    const button = [...main().querySelectorAll("button")].find((b) => named(b) === ALLOW)!;
    await act(async () => void button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })));
    expect(posts()).toEqual([]);
  });

  it("says so when an older server allowed settings that weren't shown", async () => {
    await fromBuild();
    server.trust.instead[TRUST_ACCEPT_PATH] = () => {
      server.trust.change({ findings: [BYPASS] });
      server.trust.allowed();
      return server.trust.answer("GET", TRUST_PATH, undefined)!;
    };
    await drawn.press(ALLOW);
    expect(alert()).toContain("They were allowed as they are now");
    expect(said()).toContain("The AI never asks before it acts.");
    expect(drawn.buttons(".nx-decide")).toEqual(["Go back"]);
  });

  it.each<[string, () => Response, string]>([
    ["an error", () => Response.json(RAW, { status: 500 }), "That didn't work"],
    ["a reply that isn't trusted", () => server.trust.answer("GET", TRUST_PATH, undefined)!, "That didn't work"],
    ["no reply", () => { throw new TypeError("Failed to fetch"); }, "Your project didn't answer"],
  ])("stays after %s, and tries again with the same digest", async (_what, answer, why) => {
    await fromBuild();
    server.trust.instead[TRUST_ACCEPT_PATH] = answer;
    await drawn.press(ALLOW);
    expect(heading()).toBe("What your project may do");
    expect(alert()).toContain(why);
    expect(said()).not.toMatch(/pid|\/Users\/|config accept/);
    server.trust.instead = {};
    await drawn.press("Try again");
    expect(posts().map((p) => p.body)).toEqual([{ digest: "digest-1" }, { digest: "digest-1" }]);
    isBack();
  });
});

describe("settings that changed since the last build", () => {
  const FILES = [".n-dx.json", "config/tests.json"], THESE = "Allow these changes";

  it("are named, and exactly those are accepted with their token", async () => {
    server.trust.change({ findings: [], changed: FILES });
    await fromBuild();
    expect(heading()).toBe("Your project's settings changed");
    expect([...main().querySelectorAll(".nx-lines li")].map((li) => li.textContent)).toEqual(FILES);
    expect(said()).toContain("Only the names of the files are known, not what changed inside them.");
    expect(posts()).toEqual([]);
    await pressKey(THESE);
    expect(posts()).toEqual([{ path: CHANGES_ACCEPT_PATH, body: { paths: FILES, token: "token-2" } }]);
    isBack();
  });

  it("are asked about after the project was allowed", async () => {
    server.trust.change({ changed: FILES });
    await fromBuild();
    expect(said()).not.toContain(FILES[1]);
    await drawn.press(ALLOW);
    expect(heading()).toBe("Your project's settings changed");
    expect(document.activeElement!.closest("h1")).not.toBeNull();
    // The first press worked, which another question alone doesn't tell.
    expect(alert()).toBe("What your project may do is allowed now. There is one more question before it can build.");
    await drawn.press(THESE);
    expect(posts().map((p) => p.path)).toEqual([TRUST_ACCEPT_PATH, CHANGES_ACCEPT_PATH]);
    isBack();
  });

  it("are shown again and not recorded when they changed while they were read", async () => {
    server.trust.change({ findings: [], changed: FILES });
    await fromBuild();
    server.trust.change({ changed: [".mcp.json"] });
    await drawn.press(THESE);
    expect(alert()).toContain(WHILE);
    expect([...main().querySelectorAll(".nx-lines li")].map((li) => li.textContent)).toEqual([".mcp.json"]);
    expect(server.trust.recorded).toEqual([]);
    expect(said()).not.toMatch(/pid|\/Users\/|config accept/);
    await drawn.press(THESE);
    expect(server.trust.recorded).toEqual([{ paths: [".mcp.json"], token: "token-3" }]);
  });

  it("wait while a build is going on", async () => {
    server.trust.change({ findings: [], changed: FILES });
    server.trust.building = true;
    await fromBuild();
    await drawn.press(THESE);
    expect(alert()).toBe("n-dx is building here. You can allow this when it's done.");
    expect(said()).not.toMatch(/pid|48213|\/Users\//);
    server.trust.building = false;
    await drawn.press("Try again");
    isBack();
  });

  it("are no longer in the way once the files are back as they were", async () => {
    server.trust.change({ findings: [], changed: FILES });
    await fromBuild();
    server.trust.change({ changed: [] });
    await drawn.press(THESE);
    expect(server.trust.recorded).toEqual([]);
    isBack();
  });

  it("are said to be unknown when the record is gone, and are accepted as such", async () => {
    server.trust.change({ findings: [], changed: "lost" });
    await fromBuild();
    expect(said()).toContain("What changed isn't known");
    await drawn.press("Allow them as they are");
    expect(posts().at(-1)!.body).toEqual({ paths: [], token: "token-2" });
    isBack();
  });

  it("are never said to be listed when the record went missing while they were read", async () => {
    server.trust.change({ findings: [], changed: FILES });
    await fromBuild();
    server.trust.change({ changed: "lost" });
    await drawn.press(THESE);
    expect(alert()).toBe(`${WHILE} Which ones isn't known.`);
    expect(server.trust.recorded).toEqual([]);
  });

  it("never show where n-dx keeps its own record", async () => {
    server.trust.change({ findings: [], changed: ["/Users/robin/.ndx/record.json"] });
    await open();
    expect(said()).toContain("What changed isn't known");
    expect(said()).not.toContain("robin");
  });

  it("are not known on a server that can't say, which is never put as nothing changed", async () => {
    server.trust.change({ findings: [] });
    server.trust.instead[CHANGES_PATH] = () => Response.json(RAW, { status: 404 });
    await open();
    expect(said()).toContain("Whether its settings changed since the last build isn't known right now.");
    expect(posts()).toEqual([]);
  });
});
