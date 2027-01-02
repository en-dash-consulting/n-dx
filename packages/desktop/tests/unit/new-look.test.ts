import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { closeHides, mayBeOlder, NewLook, OLDER_PROJECT } from "../../src/main/new-look.js";
import { viewMenuItems, type ViewMenuActions, type ViewMenuItem } from "../../src/main/view-menu.js";
import { appView, dashboardPath, dashboardUrl, hubOrigin, isAppPage, selectionFromUrl } from "../../src/shared/addresses.js";
import { wholeWindowBounds } from "../../src/shared/layout.js";
import { classifyNavigation } from "../../src/shared/nav-guard.js";
import { BUTTONS_INSET, frameQuery, PAGE_BAR_COLORS, titleBarOverlay, trafficLights } from "../../src/shared/window-chrome.js";

const PKG = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(PKG, path), "utf-8").replace(/\r\n/g, "\n");
const HUB = hubOrigin(3117);

describe("the new pages' address", () => {
  it("is the project's, or its worktree's, with the frame facts and the sign-in nonce", () => {
    const view = appView(frameQuery("mac"));
    expect(dashboardUrl(3117, { projectId: "shop", worktreeKey: null }, "n", view)).toBe(`${HUB}/p/shop/app/?chrome=mac&inset=78&ndx_nonce=n`);
    expect(dashboardUrl(3117, { projectId: "shop", worktreeKey: "feat" }, null, view)).toBe(`${HUB}/p/shop/w/feat/app/?chrome=mac&inset=78`);
  });

  it("is told from the dashboard's, and still names its project", () => {
    for (const path of ["/p/shop/app/", "/p/shop/app", "/p/shop/app/requests/a?x=1", "/p/shop/w/feat/app/", "/p/app/app/", "/p/shop/w/app/app/"]) {
      expect(isAppPage(HUB + path, HUB), path).toBe(true);
    }
    for (const path of ["/", "/p/shop/", "/p/shop/work", "/p/app/", "/p/app/work", "/p/shop/w/app/work", "/p/shop/apps", "/p/shop/work?to=/app/"]) {
      expect(isAppPage(HUB + path, HUB), path).toBe(false);
    }
    expect(isAppPage("https://example.com/p/shop/app/", HUB)).toBe(false);
    expect(isAppPage("not a url", HUB)).toBe(false);
    expect(selectionFromUrl(`${HUB}/p/shop/w/feat/app/requests/a`, HUB)).toEqual({ projectId: "shop", worktreeKey: "feat" });
  });
});

describe("NewLook", () => {
  const setup = (...statuses: number[]) => {
    const appPages = vi.fn(async (_projectId: string) => ({ status: statuses.shift() ?? 0, body: null }));
    const say = vi.fn();
    return { look: new NewLook("mac", say), client: { appPages }, say };
  };

  it("opens a project on its new pages when its server has them", async () => {
    const { look, client, say } = setup(200);
    expect(await look.viewFor(client, "shop")).toBe("app/?chrome=mac&inset=78");
    expect(client.appPages).toHaveBeenCalledWith("shop");
    expect(say).not.toHaveBeenCalled();
  });

  it("keeps the dashboard for a server without them, and says so once per project", async () => {
    const { look, client, say } = setup(404, 404, 404);
    expect(await look.viewFor(client, "shop")).toBeUndefined();
    expect(await look.viewFor(client, "shop")).toBeUndefined();
    expect(say).toHaveBeenCalledTimes(1);
    expect(look.isOlder("shop")).toBe(true);
    await look.viewFor(client, "other");
    expect(say).toHaveBeenCalledTimes(2);
  });

  it("says it again when the user asks for the new pages by name", async () => {
    const { look, client, say } = setup(404, 404);
    await look.viewFor(client, "shop");
    look.forget("shop");
    await look.viewFor(client, "shop");
    expect(say).toHaveBeenCalledTimes(2);
  });

  it.each([0, 401, 500, 502, 503])("does not call a server that answers %i older", async (status) => {
    const { look, client, say } = setup(status);
    expect(await look.viewFor(client, "shop")).toMatch(/^app\//);
    expect(say).not.toHaveBeenCalled();
    expect(look.isOlder("shop")).toBe(false);
  });

  it("asks about a page that was refused as unknown or as not signed in, which is how an older server refuses one", () => {
    expect([200, 302, 401, 403, 404, 500, 503].filter(mayBeOlder)).toEqual([401, 404]);
  });

  it("opens the new pages once the project's n-dx was updated", async () => {
    const { look, client } = setup(404, 200);
    await look.viewFor(client, "shop");
    expect(await look.viewFor(client, "shop")).toMatch(/^app\//);
    expect(look.isOlder("shop")).toBe(false);
  });

  it("leads to one page of a project with the same frame facts as its home", () => {
    const { look } = setup();
    expect(look.pageView("/result/a%20b")).toBe("app/result/a%20b?chrome=mac&inset=78");
    expect(dashboardUrl(3117, { projectId: "shop", worktreeKey: "k" }, "n", look.pageView("/usage"))).toBe(`${HUB}/p/shop/w/k/app/usage?chrome=mac&inset=78&ndx_nonce=n`);
  });

  it("keeps a Mac app in the Dock when its window is closed, only in the new look and never on the way out", () => {
    const facts = { platform: "darwin", newLook: true, quitting: false };
    expect(closeHides(facts)).toBe(true);
    for (const other of [{ newLook: false }, { quitting: true }, { platform: "win32" }]) expect(closeHides({ ...facts, ...other })).toBe(false);
  });

  it("says it in plain words, with no address, status or command", () => {
    expect(`${OLDER_PROJECT.message} ${OLDER_PROJECT.detail}`).not.toMatch(/404|\/app|server|hub|`|—/i);
  });
});

describe("the frame around the new pages", () => {
  it("names the frame and the room its buttons take, and nothing where the system draws the frame", () => {
    expect(frameQuery("mac")).toBe("chrome=mac&inset=78");
    expect(frameQuery("windows")).toBe("chrome=windows&inset=138");
    expect(frameQuery("system")).toBe("");
    expect(appView(frameQuery("system"))).toBe("app/");
  });

  it("leaves the same room as the shell's own strip does", () => {
    const css = read("src/renderer/shell.css");
    expect(css).toContain(`padding-left: ${BUTTONS_INSET.mac}px;`);
    expect(css).toContain(`calc(100% - ${BUTTONS_INSET.windows}px)`);
  });

  it("covers the whole window, and is out of the way while hidden", () => {
    expect(wholeWindowBounds(1200, 800, true)).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
    expect(wholeWindowBounds(1200, 800, false)).toEqual({ x: 0, y: 800, width: 1200, height: 800 });
  });

  it("takes the shell's strip away under the page, so it can't drag what lies over it", () => {
    expect(read("src/renderer/shell.css")).toMatch(/\.page-fills \.strip \{\s*display: none;/);
    expect(read("src/renderer/shell.ts")).toContain('classList.toggle("page-fills", state.pageFills)');
  });

  it("draws Windows' buttons in the page's own bar, inside its height", () => {
    const brand = read("../app/src/domain/brand.ts");
    const bar = Number(/grid-template-rows: ([\d.]+)rem/.exec(read("../app/src/ui/css/frame.css"))?.[1]) * 16;
    for (const theme of ["dark", "light"] as const) {
      expect(brand.slice(brand.indexOf(`    ${theme}: {`)).match(/ bar: "([^"]+)"/)?.[1], theme).toBe(PAGE_BAR_COLORS[theme]);
      const overlay = titleBarOverlay(theme, true);
      expect(overlay.color).toBe(PAGE_BAR_COLORS[theme]);
      expect(overlay.height).toBeGreaterThan(bar - 2);
      expect(overlay.height).toBeLessThan(bar);
    }
  });

  it("puts the traffic lights back where they were for the dashboard", () => {
    expect(trafficLights(false)).toEqual({ x: 14, y: 13 });
    expect(trafficLights(true)).toEqual({ x: 14, y: 16 });
  });
});

describe("the navigation guard", () => {
  it("goes by where a link leads and not by the page it is on, so both looks refuse the same addresses", () => {
    const targets = ["file:///etc/passwd", "javascript:alert(1)", "http://user:pw@127.0.0.1:3117/", "https://example.com/", "http://127.0.0.1:4000/p/shop/app/"];
    expect(targets.map((url) => classifyNavigation(url, HUB))).toEqual(["deny", "deny", "deny", "external", "external"]);
    const selection = { projectId: "shop", worktreeKey: null };
    for (const view of [undefined, appView(frameQuery("mac"))]) expect(classifyNavigation(HUB + dashboardPath(selection, view), HUB)).toBe("allow");
    // One view, one guard: nothing in it asks which look is on.
    const source = read("src/main/desktop.ts");
    const guard = source.slice(source.indexOf("#guardDashboard(): void {"), source.indexOf("// ── IPC"));
    expect(guard).toContain("classifyNavigation(url, this.#origin())");
    expect(guard).not.toMatch(/newLook|appShown|isAppPage/);
  });
});

describe("the View menu", () => {
  const actions = (): ViewMenuActions => ({
    toggleSidebar: vi.fn(), back: vi.fn(), forward: vi.fn(), reload: vi.fn(), developerTools: vi.fn(),
    setNewLook: vi.fn(), openDashboard: vi.fn(), openNewPages: vi.fn(), openSection: vi.fn(), setNotifications: vi.fn(),
  });
  const labels = (items: ViewMenuItem[]) => items.map((item) => item.label ?? "-");
  const find = (items: ViewMenuItem[], label: string) => items.find((item) => item.label === label)!;

  it("is the dashboard's with the look off, and the one setting", () => {
    const act = actions();
    const items = viewMenuItems({ newLook: false, pageFills: false, hasProject: true, notifications: true }, act);
    expect(labels(items)).toEqual(["Toggle Sidebar", "-", "Back", "Forward", "Reload Dashboard", "-", "New look (preview)", "-", "Developer Tools"]);
    expect(items.filter((item) => item.enabled === false)).toEqual([]);
    expect(find(items, "New look (preview)")).toMatchObject({ type: "checkbox", checked: false });
    find(items, "New look (preview)").click!({ checked: true });
    expect(act.setNewLook).toHaveBeenCalledWith(true);
  });

  it("leads to the dashboard and every monitor view with the look on", () => {
    const act = actions();
    const items = viewMenuItems({ newLook: true, pageFills: true, hasProject: true, notifications: true }, act);
    expect(find(items, "New look (preview)").checked).toBe(true);
    find(items, "Open the dashboard").click!({ checked: false });
    expect(act.openDashboard).toHaveBeenCalledOnce();
    find(items, "Open the new pages").click!({ checked: false });
    expect(act.openNewPages).toHaveBeenCalledOnce();
    const monitor = find(items, "Monitor").submenu!;
    expect(labels(monitor)).toEqual(["Overview", "All runs", "Attention", "Queue"]);
    monitor[2].click!({ checked: false });
    expect(act.openSection).toHaveBeenCalledWith("attention");
    const notifications = find(items, "Notifications");
    expect(notifications).toMatchObject({ type: "checkbox", checked: true });
    notifications.click!({ checked: false });
    expect(act.setNotifications).toHaveBeenCalledWith(false);
    // The page covers the shell's sidebar.
    expect(find(items, "Toggle Sidebar").enabled).toBe(false);
  });

  it("offers no project page while there is no project", () => {
    const items = viewMenuItems({ newLook: true, pageFills: false, hasProject: false, notifications: true }, actions());
    expect(find(items, "Open the dashboard").enabled).toBe(false);
    expect(find(items, "Open the new pages").enabled).toBe(false);
  });
});
