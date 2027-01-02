// @vitest-environment jsdom
import "./browser.js";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { ActReply, AppState, FileShown, ToSave } from "../src/contract.js";
import { fixture } from "../src/source/fixture.js";
import { changed, draw, gate, named, type Drawn } from "./draw.js";
import { UNSAVED } from "./fake/unbuilt.js";
import { pressKey, tabTo } from "./keyboard.js";

/* Unsaved files somebody added, saved in the project from the page: before a build, and after one that stopped. */

const LOGO: FileShown = { path: "logo.png", fingerprint: "one" }, NOTES: FileShown = { path: "notes.txt", fingerprint: "two" };
const SAVE = "Save logo.png in the project", BUILD = "Build it";
const HISTORY = "becomes part of the project's history and goes along when the project is shared.";
const MENTIONED = "The AI mentioned logo.png, which isn't saved yet.";
const can: AppState["can"] = [...fixture.can, "save-files", "my-version-back"];
const state: AppState = { ...fixture, can };
const refusal = (canSave: ToSave): ActReply => ({ ...UNSAVED("search"), id: undefined, canSave }) as ActReply;
const FAILED = { stage: "ready", trouble: "The build stopped before it finished.", stillInFolder: true };
const after = (toSave: ToSave | undefined, fields = {}) => changed("search", { ...FAILED, toSave, ...fields }, state);

let drawn: Drawn;
afterEach(() => drawn.close());
const open = async (given: AppState, path = "/requests/search") => (drawn = await draw(given, path));
const main = () => drawn.page.querySelector("main")!;
const text = () => main().textContent!;
const buttons = () => [...main().querySelectorAll("button")].map(named);
const button = (name: string) => [...main().querySelectorAll("button")].find((b) => named(b) === name)!;
const boxes = () => [...main().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const tick = (i: number) => act(async () => boxes()[i]!.click());
const noteOf = (it: Element) => document.getElementById(it.getAttribute("aria-describedby")!)!.textContent;
const posts = () => drawn.server.asked.filter((a) => a.method === "POST").map((a) => ({ act: a.path.split("/").at(-1), args: a.body }));
/** Presses "Build it" and has it refused over these files. */
async function refusedOver(canSave: ToSave, given = state) {
  await open(given);
  drawn.server.replies["build-now"] = refusal(canSave);
  await pressKey(BUILD);
  delete drawn.server.replies["build-now"];
}

describe("before a build", () => {
  it("saves the one file there is, says what that means, and has Build it next", async () => {
    await refusedOver({ files: [LOGO] });
    expect(boxes()).toEqual([]);
    expect(noteOf(await tabTo(SAVE))).toBe(`It ${HISTORY}`);
    await pressKey(SAVE);
    expect(posts().at(-1)).toEqual({ act: "save-files", args: { id: "search", files: [LOGO] } });
    expect(main().querySelector('[role="alert"]')).toBeNull();
    expect(named(document.activeElement!)).toBe(BUILD);
    await pressKey(BUILD);
    expect(posts().at(-1)).toEqual({ act: "build-now", args: { id: "search" } });
  });

  it("chooses none of several, and the button says how many it saves", async () => {
    await refusedOver({ files: [LOGO, NOTES], more: 3 });
    expect(boxes().map((box) => [box.closest("label")!.textContent, box.checked])).toEqual([["logo.png", false], ["notes.txt", false]]);
    expect(text()).toContain("3 more files aren't listed here.");
    expect(button("Choose what to save").disabled).toBe(true);
    await tick(1);
    expect(noteOf(button("Save 1 file in the project"))).toBe(`Each of them ${HISTORY}`);
    await tick(0);
    expect(buttons()).toContain("Save 2 files in the project");
    await tick(0);
    await pressKey("Save 1 file in the project");
    expect(posts().at(-1)).toEqual({ act: "save-files", args: { id: "search", files: [NOTES] } });
  });

  it("counts what is ticked also when the rest of a long list is hidden", async () => {
    const files = Array.from({ length: 12 }, (_, i) => ({ path: `walk-${i}.gpx`, fingerprint: `${i}` }));
    await refusedOver({ files });
    expect(boxes()).toHaveLength(5);
    await pressKey("Show all 12");
    await tick(11);
    await pressKey("Show fewer");
    expect(buttons()).toContain("Save 1 file in the project");
  });

  it("says why a file was not saved, with the ways on of that", async () => {
    await refusedOver({ files: [LOGO] });
    const now = { ...LOGO, staged: "x" }, said = "Another version of logo.png is prepared in git, so nothing was saved yet.";
    drawn.server.replies["save-files"] = {
      ok: false, said,
      ways: [{ label: "Save the version in the folder", act: "save-files", args: { id: "search", files: [now] }, note: "It is replaced." }],
    };
    await pressKey(SAVE);
    expect(text()).toContain(said);
    expect(buttons()).not.toContain(SAVE);
    delete drawn.server.replies["save-files"];
    await pressKey("Save the version in the folder");
    expect(posts().at(-1)).toEqual({ act: "save-files", args: { id: "search", files: [now] } });
    expect(text()).not.toContain(said);
  });

  it("has nothing to press where the server can't save files", async () => {
    await refusedOver({ files: [LOGO] }, fixture);
    expect(buttons()).toContain("Build anyway");
    expect(buttons()).not.toContain(SAVE);
  });
});

const told = () => [...main().querySelectorAll('[role="status"]')].map((x) => x.textContent).filter((x) => /saved|back/.test(x!));
const ONE = "logo.png is saved in the project.";
const panels = () => [...main().querySelectorAll(".nx-panel h2")].map((x) => x.textContent);
/** Another version of these files was made by the project's own check. */
const MINE = (...files: FileShown[]): ActReply => ({
  ok: false, said: "They changed while the project's own check ran.",
  ways: [{ label: "Put mine back", act: "my-version-back", args: { id: "search", files: files.map((f) => ({ ...f, mine: "x" })) } }],
});

describe("once files were saved", () => {
  it.each([
    ["/requests/search", BUILD], ["/pending", "Build it: Search the logbook"],
  ])("says so where the button was, until the next press: %s", async (path, build) => {
    await open(state, path);
    drawn.server.replies["build-now"] = refusal({ files: [LOGO] });
    await pressKey(build);
    await pressKey(SAVE);
    expect(told()).toEqual([ONE]);
    expect(main().querySelector('[role="status"].nx-told')!.parentElement!.contains(button(build))).toBe(true);
    await pressKey(build);
    expect(told()).toEqual([]);
  });

  it("is gone when somebody comes back to the page", async () => {
    await refusedOver({ files: [LOGO] });
    await pressKey(SAVE);
    expect(told()).toEqual([ONE]);
    await drawn.follow("Pending work");
    expect(told()).toEqual([]);
    await drawn.follow("Search the logbook");
    expect(told()).toEqual([]);
  });

  it("goes with a press of another button about the same request", async () => {
    await open(after({ files: [LOGO, NOTES] }));
    await tick(0);
    await pressKey("Save 1 file in the project");
    expect(told()).toEqual([ONE]);
    await pressKey("Set it aside");
    expect(told()).toEqual([]);
  });

  it("is said once when the page has both places", async () => {
    await open(changed("search", { toSave: { files: [LOGO, NOTES] } }, state));
    drawn.server.replies["build-now"] = refusal({ files: [LOGO, NOTES] });
    await pressKey(BUILD);
    await tick(0);
    await tick(1);
    await pressKey("Save 2 files in the project");
    expect(told()).toEqual(["2 files are saved in the project."]);
  });

  it.each([
    [[NOTES], "Your version of notes.txt is back. It isn't saved yet."],
    [[LOGO, NOTES], "Your versions of logo.png and notes.txt are back. They aren't saved yet."],
    [[LOGO, NOTES, LOGO, NOTES], "Your versions of 4 files are back. They aren't saved yet."],
  ])("says that a version is back, which isn't saved (%#)", async (files, said) => {
    await refusedOver({ files: [LOGO] });
    drawn.server.replies["save-files"] = MINE(...files);
    await pressKey(SAVE);
    await pressKey("Put mine back");
    expect(told()).toEqual([said]);
  });
});

describe.each(["/requests/search", "/building/search"])("after a build that stopped: %s", (path) => {
  it("says what was saved in a panel without the title of what isn't, and above the list while some are left", async () => {
    await open(after({ files: [LOGO, NOTES] }), path);
    await tick(0);
    await pressKey("Save 1 file in the project");
    expect(panels()).toContain("Not saved yet");
    expect(text().indexOf(ONE)).toBeLessThan(text().indexOf("Save notes.txt in the project"));
    await pressKey("Save notes.txt in the project");
    expect(told()).toEqual(["notes.txt is saved in the project."]);
    expect(panels()).not.toContain("Not saved yet");
    expect(document.activeElement!.closest("h1")).not.toBeNull();
  });

  it("offers the file the AI mentioned, without calling it the reason, and then has the work set aside", async () => {
    await open(after({ files: [LOGO], said: MENTIONED }), path);
    expect(text()).toContain(MENTIONED);
    await pressKey(SAVE);
    expect(posts()).toEqual([{ act: "save-files", args: { id: "search", files: [LOGO] } }]);
    expect(text()).not.toContain(MENTIONED);
    expect(buttons()).not.toContain(SAVE);
    await pressKey("Set it aside");
    expect(buttons()).toContain(path.startsWith("/building") ? "Build it" : BUILD);
  });

  it("keeps a refusal to be read when the file is another by then", async () => {
    await open(after({ files: [LOGO] }), path);
    const said = "logo.png changed since this page showed it, so nothing was saved.";
    drawn.server.replies["save-files"] = { ok: false, said, needs: "changed-since", ways: [] };
    await pressKey(SAVE);
    drawn.server.change(after({ files: [{ ...LOGO, fingerprint: "new" }] }));
    await drawn.look();
    expect(text()).toContain(said);
  });

  it("sends it once while it is on its way", async () => {
    await open(after({ files: [LOGO] }), path);
    const { open: answer, opened } = gate();
    drawn.server.before = async (one) => { if (one.method === "POST") await opened; };
    await drawn.press(SAVE);
    await drawn.press("Saving…");
    await act(async () => answer());
    expect(posts()).toHaveLength(1);
  });

  it("is not there when there is nothing to save", async () => {
    await open(after(undefined), path);
    expect(text()).not.toContain("Not saved yet");
  });
});
