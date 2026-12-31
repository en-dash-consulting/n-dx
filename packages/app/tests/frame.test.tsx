// @vitest-environment jsdom
import "./browser.js";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectOf } from "../src/base.js";
import { frameIn, wearFrame } from "../src/frame.js";
import { fixture } from "../src/source/fixture.js";
import { draw, type Drawn } from "./draw.js";

const css = readFileSync(join(import.meta.dirname, "../src/ui/css/frame.css"), "utf-8");
const page = document.documentElement;
const visit = (address: string) => {
  delete page.dataset["chrome"];
  page.removeAttribute("style");
  window.history.replaceState(null, "", address);
  wearFrame();
  return { chrome: page.dataset["chrome"], room: page.style.getPropertyValue("--window-buttons") };
};

describe("the window's frame", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => { vi.restoreAllMocks(); });

  it("leaves room for the window's buttons as the desktop app says", () => {
    expect(visit("/p/shop/app/?chrome=mac&inset=78")).toEqual({ chrome: "mac", room: "78px" });
    expect(visit("/p/shop/app/?chrome=windows&inset=138")).toEqual({ chrome: "windows", room: "138px" });
  });

  it("is kept on a reload further down and in another project, where the address no longer says it", () => {
    visit("/p/shop/app/?chrome=mac&inset=78");
    expect(visit("/p/shop/app/requests/search")).toEqual({ chrome: "mac", room: "78px" });
    expect(visit("/p/other/app/")).toEqual({ chrome: "mac", room: "78px" });
  });

  it("is none in a browser", () => {
    expect(visit("/app/")).toEqual({ chrome: undefined, room: "" });
  });

  it("still fits the page when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(visit("/app/?chrome=mac&inset=78")).toEqual({ chrome: "mac", room: "78px" });
  });

  it.each(["", "?chrome=mac", "?chrome=system&inset=78", "?chrome=mac&inset=9999", "?chrome=mac&inset=-4", "?chrome=mac&inset=1;x"])(
    "takes nothing from %j", (search) => expect(frameIn(search)).toBeUndefined(),
  );

  it("drags by the top bar and not by what is pressed on it, only in the desktop app", () => {
    expect(css).toContain(":root[data-chrome] .nx-title { -webkit-app-region: drag; }");
    expect(css).toMatch(/:root\[data-chrome\] \.nx-title :is\(button, a, input, [^{]*\) \{ -webkit-app-region: no-drag; \}/);
    expect(css).toMatch(/\[data-chrome="mac"\] \.nx-title \{ padding-left: var\(--window-buttons\)/);
    expect(css).toMatch(/\[data-chrome="windows"\] \.nx-title \{ padding-right: calc\(var\(--window-buttons\)/);
    expect(css.match(/-webkit-app-region/g)).toHaveLength(2);
  });
});

describe("the project's menu", () => {
  const NAME = "trailnotes, project menu";
  let drawn: Drawn;
  beforeEach(async () => { drawn = await draw(fixture); });
  afterEach(() => drawn.close());
  const menu = () => drawn.page.querySelector(".nx-pop");

  it("opens the dashboard with a page load, one step above these pages", async () => {
    expect(menu()).toBeNull();
    await drawn.press(NAME);
    const link = [...menu()!.querySelectorAll("a")].find((a) => a.textContent!.startsWith("Open the dashboard"));
    expect(link!.getAttribute("href")).toBe("/");
    expect(["/app", "/p/shop/app", "/p/app/app", "/p/shop/w/copy/app"].map(projectOf)).toEqual(["", "/p/shop", "/p/app", "/p/shop/w/copy"]);
  });

  it("closes with Escape and gives the keyboard back to the project's name", async () => {
    await drawn.press(NAME);
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(menu()).toBeNull();
    expect(document.activeElement!.getAttribute("aria-label")).toBe(NAME);
  });

  it("closes when something else is pressed, and once it led somewhere", async () => {
    await drawn.press(NAME);
    await act(async () => void drawn.page.querySelector("main")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(menu()).toBeNull();
    await drawn.press(NAME);
    await act(async () => menu()!.querySelector("a")!.click());
    expect(menu()).toBeNull();
    expect(drawn.page.querySelector("h1")!.textContent).toContain("About");
  });

  it("can be read by a screen reader", async () => {
    await drawn.press(NAME);
    const { violations } = await axe.run(menu()!, { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
    expect(menu()!.textContent).not.toMatch(/—|\b(worktree|PRD|hench|rex)\b/i);
  });
});

describe("the look the desktop app follows", () => {
  it("is on the page as data-theme, and changes with the person's choice", async () => {
    // jsdom has no constructed style sheets.
    vi.stubGlobal("CSSStyleSheet", class { replaceSync() {} });
    Object.defineProperty(document, "adoptedStyleSheets", { value: [], writable: true, configurable: true });
    const [{ wearTheme }, { session }] = await Promise.all([import("../src/theme.js"), import("../src/ui/session.js")]);
    wearTheme();
    expect(page.dataset["theme"]).toBe("dark");
    session.set({ scheme: "light" });
    expect(page.dataset["theme"]).toBe("light");
    vi.unstubAllGlobals();
  });
});
