// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActReply, AppState } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { read } from "../src/ui/model.js";
import { needs } from "../src/ui/needs.js";
import { reply } from "../src/ui/replies.js";
import { buildOf, GOING, TROUBLED } from "./builds.js";
import { changed, draw, gate, named, type Drawn } from "./draw.js";
import { pressKey, tabTo } from "./keyboard.js";

/* The person's own files that a build changed: which they are, and the two ways to settle it. */

const FILES = ["notes.txt", "drawing.png"], WHY = "The build changed 2 files of yours that weren't saved yet.";
const BACK = "Put them back as they were", FINE = "They are fine as they are", LATER = "You can settle this when the build has ended.";
const BACK_NOTE = "What you changed in them yourself since the build began goes out of the folder too. "
  + "n-dx keeps that version as well, on this computer.";
const FINE_NOTE = "n-dx lets go of its copy then.";
const OWN = { filesKept: FILES, troubleWhy: WHY };
const can: AppState["can"] = [...fixture.can, "files-back", "files-fine"];
const given = (state: AppState, fields: Record<string, unknown> = OWN) => changed("tides", fields, { ...state, can });
const at = (request: Record<string, unknown>) =>
  given(buildOf({ steps: [{ state: "done", label: "Show the tides" }] }), { ...OWN, ...request });

const FAILED = { stage: "ready", trouble: "Some tests do not pass." };
const LEFT = { stage: "out", outWas: "building", trouble: "What it had done is still in the folder." };
type State = [how: string, state: AppState];
const ENDED: State[] = [
  ["failed", at(FAILED)], ["stopped", at({ stage: "out", outWas: "building" })], ["stopped, with its work in the folder", at(LEFT)],
  ["trying", at({ stage: "trying" })], ["trying, with trouble", at({ stage: "trying", trouble: "It is slow." })],
  ["kept", at({ stage: "kept" })], ["undone", at({ stage: "out", outWas: "trying" })],
];
const GOES: State[] = [
  ["going", given(GOING)], ...["quiet", "queued", "paused"].map((how): State => [how, given(TROUBLED[how]!)]),
];
const PAGES = ["/building/tides", "/result/tides", "/requests/tides"];
const onEach = (states: State[]) => PAGES.flatMap((path) => states.map(([how, state]) => [path, how, state] as const));

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (state: AppState, path: string) => (drawn = await draw(state, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const panel = () => [...main().querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === "Your own files");
const buttons = (within: Element = main()) => [...within.querySelectorAll("button")].map(named);
const noteOf = (button: Element) => document.getElementById(button.getAttribute("aria-describedby")!)!.textContent;
const alert = () => panel()?.querySelector('[role="alert"]');
const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => ({ act: a.path.split("/").at(-1), args: a.body }));
const heading = () => main().querySelector("h1 .nx-heading")!;
const shop = () => read(drawn.store, drawn.live.get().said!);

describe("the panel", () => {
  it.each(onEach([...ENDED, ...GOES]))("names every file and says why once: %s, %s", async (path, _how, state) => {
    await open(state, path);
    for (const file of FILES) expect(panel()!.textContent).toContain(file);
    expect(panel()!.textContent).toContain(WHY);
    expect(text().split(WHY)).toHaveLength(2);
  });

  it.each(onEach(ENDED))("has both ways to settle it once the build ended: %s, %s", async (path, _how, state) => {
    await open(state, path);
    expect(buttons(panel()!)).toEqual([BACK, FINE]);
    expect(text()).not.toContain(LATER);
  });

  it.each(onEach(GOES))("has none while it is built or waits, and says when: %s, %s", async (path, _how, state) => {
    await open(state, path);
    expect(buttons(panel()!)).toEqual([]);
    expect(panel()!.textContent).toContain(LATER);
  });

  it.each(PAGES)("comes before what there is to look at: %s", async (path) => {
    await open(at({ stage: "trying", done: "It shows the tides" }), path);
    expect(main().querySelector("section h2")!.textContent).toBe("Your own files");
  });

  it("shows all of a long list on a press", async () => {
    const many = Array.from({ length: 12 }, (_, i) => `file-${i}.txt`);
    await open(at({ stage: "trying", filesKept: many }), "/result/tides");
    expect(panel()!.textContent).not.toContain("file-11.txt");
    await pressKey("Show all 12");
    for (const file of many) expect(panel()!.textContent).toContain(file);
  });

  it("speaks of one file as one", async () => {
    await open(at({ stage: "trying", filesKept: ["notes.txt"] }), "/result/tides");
    expect(buttons(panel()!)).toEqual(["Put it back as it was", "It is fine as it is"]);
    expect(noteOf(await tabTo("Put it back as it was"))).toBe(BACK_NOTE.replace("in them", "in it"));
  });

  it.each([["files-back", BACK], ["files-fine", FINE]] as const)("has only %s where the server can do only that", async (name, said) => {
    await open({ ...at({ stage: "trying" }), can: [name] }, "/result/tides");
    expect(buttons(panel()!)).toEqual([said]);
  });

  it.each(PAGES)("isn't there without such files: %s", async (path) => {
    await open(given(buildOf({}), { stage: "trying" }), path);
    expect(panel()).toBeUndefined();
  });

  it.each(onEach([
    ["trying", at({ stage: "trying", filesKept: undefined })], ["kept", at({ stage: "kept", filesKept: undefined })],
    ["going", given(GOING, { troubleWhy: WHY })],
  ]))("says why without names and without buttons when the files are back: %s, %s", async (path, _how, state) => {
    await open(state, path);
    expect(text().split(WHY)).toHaveLength(2);
    expect(panel()!.textContent).toBe(`Your own files${WHY}`);
  });
});

describe("a result with nothing wrong but these files", () => {
  const fine = at({ stage: "trying" });

  it("is offered to be kept as before, and nothing says that something is wrong", async () => {
    await open(fine, "/result/tides");
    expect(main().querySelector("h1")!.textContent).toBe("Tide times is ready to try");
    expect(buttons()).toContain("Keep it");
    expect(text()).not.toMatch(/wrong|anyway/);
  });

  it.each([...PAGES, "/", "/building", "/pending"])("has no more marks of trouble than one without them: %s", async (path) => {
    const marks = () => [...drawn.page.querySelectorAll(".stop, .paused")].map((e) => e.outerHTML);
    await open(at({ stage: "trying", filesKept: undefined, troubleWhy: undefined }), path);
    const asks = () => needs(shop()).map((n) => n.title), before = [marks(), asks()];
    await drawn.close();
    await open(fine, path);
    expect([marks(), asks()]).toEqual(before);
    expect(asks()).toContain("Tide times is ready to try");
  });

  it.each(["trying", "kept"])("is told by the Guide with these words: %s", async (stage) => {
    await open(at({ stage }), "/");
    expect(reply("Tide times", shop()).text).toContain(WHY);
  });
});

describe("settling it", () => {
  const ACTS = [["files-back", BACK, BACK_NOTE], ["files-fine", FINE, FINE_NOTE]] as const;

  it.each(PAGES.flatMap((path) => ACTS.map((one) => [path, ...one] as const)))(
    "sends the act for this request, and the panel goes: %s, %s", async (path, name, said, note) => {
      await open(at({ stage: "trying" }), path);
      expect(noteOf(await tabTo(said))).toBe(note);
      await pressKey(said);
      expect(posts()).toEqual([{ act: name, args: { id: "tides" } }]);
      expect(panel()).toBeUndefined();
      expect(text()).not.toContain(WHY);
      expect(document.activeElement).toBe(heading());
    });

  const REFUSED: ActReply = {
    ok: false, said: "Somebody is writing to notes.txt right now.",
    ways: [{ label: "Try again", act: "files-back", args: { id: "tides" } }],
  };
  const SAID = "Somebody is writing to notes.txt right now.Try again";

  it.each(PAGES)("says a refusal with its ways on, also when the files are gone from the record: %s", async (path) => {
    await open(at({ stage: "trying" }), path);
    drawn.server.replies["files-back"] = REFUSED;
    await pressKey(BACK);
    expect(alert()!.textContent).toBe(SAID);
    drawn.server.change(at({ stage: "trying", filesKept: undefined, troubleWhy: undefined }));
    await drawn.look();
    expect(alert()!.textContent).toBe(SAID);
    expect(buttons(panel()!)).toEqual(["Try again"]);
  });

  it("lets go of the refusal of one once the other was done", async () => {
    await open(at({ stage: "trying" }), "/result/tides");
    drawn.server.replies["files-back"] = REFUSED;
    await pressKey(BACK);
    await pressKey(FINE);
    expect(panel()).toBeUndefined();
    expect(document.activeElement).toBe(heading());
  });

  it.each(PAGES)("has the other one once when the refusal offers it, with what to know about it then: %s", async (path) => {
    await open(at({ stage: "trying" }), path);
    const note = "This also deletes what was there before you put your files back.";
    drawn.server.replies["files-back"] = {
      ok: false, said: "notes.txt is saved in the project too.", ways: [{ label: FINE, act: "files-fine", args: { id: "tides" }, note }],
    };
    await pressKey(BACK);
    expect(buttons(panel()!)).toEqual([BACK, FINE]);
    expect(noteOf(await tabTo(FINE))).toBe(note);
    await pressKey(FINE);
    expect(posts().map((one) => one.act)).toEqual(["files-back", "files-fine"]);
    expect(panel()).toBeUndefined();
    expect(document.activeElement).toBe(heading());
  });

  it("sends nothing else about it meanwhile", async () => {
    await open(at({ stage: "trying" }), "/result/tides");
    const { open: answer, opened } = gate();
    drawn.server.before = async (one) => { if (one.method === "POST") await opened; };
    await drawn.press(BACK);
    expect(buttons(panel()!)).toEqual(["Putting them back…", FINE]);
    await drawn.press(FINE);
    await act(async () => {
      answer();
      await vi.waitFor(() => expect(drawn.store.graph.getNode("tides")).not.toHaveProperty("filesKept"));
    });
    expect(posts()).toHaveLength(1);
  });
});

describe("what a build does to the folder", () => {
  const SAID = "Better not change anything in this folder while it builds. What you change there is saved with the build, "
    + "or set aside with it when you stop it.";

  it.each([["going", GOING], ["quiet", TROUBLED["quiet"]!]] as State[])("is said before anything is pressed: %s", async (_how, state) => {
    await open(state, "/building/tides");
    expect(text()).toContain(SAID);
  });

  it.each([
    ...["queued", "paused", "elsewhere", "failed"].map((how): State => [how, TROUBLED[how]!]),
    ["trying", buildOf({ request: { stage: "trying" } })], ["stopped", buildOf({ request: { stage: "out", outWas: "building" } })],
  ] as State[])("isn't said of one that is %s", async (_how, state) => {
    await open(state, "/building/tides");
    expect(text()).not.toContain("Better not change");
  });
});
