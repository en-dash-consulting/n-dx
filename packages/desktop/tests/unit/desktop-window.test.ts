/** The window itself, over a stand-in for Electron and one for the hub. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Desktop } from "../../src/main/desktop.js";
import type { HubResponse } from "../../src/main/hub-client.js";
import { HIDDEN_POLL_MS } from "../../src/main/monitor.js";
import { hubOrigin } from "../../src/shared/addresses.js";
import { IPC, type ShellCommand } from "../../src/shared/ipc.js";
import { app, BrowserWindow, ipcMain, Menu, Notification, resetElectron, WebContentsView } from "../helpers/fake-electron.js";

const hub = vi.hoisted(() => ({ client: null as unknown, pid: 1 }));

vi.mock("electron", () => import("../helpers/fake-electron.js"));
vi.mock("../../src/main/connection.js", () => ({
  locateHub: async () =>
    hub.client ? { kind: "found", client: hub.client, pid: hub.pid, buildVersion: null } : { kind: "unresponsive", port: 3117, reason: "It did not answer." },
}));
vi.mock("../../src/main/prefs.js", async (original) => {
  const prefs = await original<typeof import("../../src/main/prefs.js")>();
  const remembered = { ...prefs.DEFAULT_PREFS, newLook: true, selection: { projectId: "shop", worktreeKey: null } };
  return { ...prefs, savePrefs: () => {}, loadPrefs: () => ({ ...remembered }) };
});

const ORIGIN = hubOrigin(3117);
const settle = () => vi.advanceTimersByTimeAsync(0);
/** The next look at the hub's list of projects. */
const polled = () => vi.advanceTimersByTimeAsync(5_000);

/** A hub with these projects. Each has one request, at `stage`. */
class FakeClient {
  readonly port = 3117;
  readonly origin = ORIGIN;
  up = true;
  stage = "building";
  /** The builds of each request. */
  runs: { id: string; [field: string]: unknown }[] = [];
  /** While set, a project's answer is on its way until this settles. */
  held: Promise<void> | null = null;
  copies = ["feat"];
  states: Record<string, string> = { shop: "healthy", other: "healthy" };

  #answer(body: unknown): HubResponse {
    return this.up ? { status: 200, body } : { status: 0, body: null };
  }
  async projects() {
    return this.#answer({ projects: Object.entries(this.states).map(([id, state]) => ({ id, name: id, status: { state } })) });
  }
  async workspaces() {
    return this.#answer({ anchor: "main", workspaces: ["main", ...this.copies].map((key) => ({ key, path: `/${key}` })) });
  }
  async appState(at: { projectId: string }) {
    await this.held;
    const id = `of-${at.projectId}`;
    return this.#answer({
      contract: 1, now: "", gaps: [],
      nodes: [{ id, kind: "request", label: "One", stage: this.stage }, ...this.runs.map((run) => ({ kind: "run", label: "Build", ...run }))],
      edges: this.runs.map((run) => ({ kind: "run-of", from: run.id, to: id })),
    });
  }
  async appPages() {
    return this.#answer(null);
  }
  async queue() {
    return this.#answer(null);
  }
  async live() {
    return this.#answer(null);
  }
  async mintNonce() {
    return null;
  }
}

/** The app with "shop" open on its first page, and a notification on show for each project's result. */
async function opened() {
  const client = new FakeClient();
  hub.client = client;
  const desktop = new Desktop({
    ndxHome: "/home", launch: { projectDir: null, hubPort: null, problems: [] } as never, env: {}, prefsFile: "/prefs.json", distDir: "/dist",
    build: { isPackaged: false, version: "1.0.0", releaseSigned: false, teamId: null, arch: "arm64" },
  });
  desktop.start();
  await settle();
  const page = WebContentsView.last.webContents;
  page.arrive();
  await settle();
  client.stage = "trying";
  await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
  expect(Notification.shown).toHaveLength(2);
  page.asked.length = 0;

  const command = (what: ShellCommand) => ipcMain.emit(IPC.command, { sender: { id: BrowserWindow.last.webContents.id } }, what);
  const menu = (label: string, checked = false) => {
    const items = Menu.template.flatMap((item) => (Array.isArray(item.submenu) ? item.submenu : []));
    items.find((item) => item.label === label)!.click!({ checked });
  };
  const press = (projectId: "shop" | "other") => Notification.shown[projectId === "shop" ? 0 : 1]!.emit("click");
  /** The pages asked for since, without their query. */
  const asked = () => page.asked.map((url) => new URL(url).pathname);
  return { client, page, command, menu, press, asked };
}

const FIRST = "/p/shop/app/", DASHBOARD = "/p/shop/work";
const RESULT = "/p/shop/app/result/of-shop", OTHERS = "/p/other/app/result/of-other";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  BrowserWindow.last.emit("closed");
  resetElectron();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a notification that is pressed", () => {
  it("opens its page at once when the project is there", async () => {
    const { press, asked } = await opened();
    press("other");
    await settle();
    expect(asked()).toEqual([OTHERS]);
  });

  it("opens its page once its project is back", async () => {
    const { client, press, asked } = await opened();
    client.states["other"] = "stopped";
    await polled();
    press("other");
    await polled();
    expect(asked()).toEqual([]);
    client.states["other"] = "healthy";
    await polled();
    await polled();
    expect(asked()).toEqual([OTHERS]);
  });

  it("opens its page once the hub is back, also as another one", async () => {
    const { client, press, asked } = await opened();
    client.up = false;
    hub.client = null;
    await polled();
    press("shop");
    await polled();
    expect(asked()).toEqual([]);
    client.up = true;
    hub.client = client;
    hub.pid += 1;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(asked()).toEqual([RESULT]);
  });

  it("asks for its page again when loading it failed, and no more once it came", async () => {
    const { page, press, asked } = await opened();
    press("shop");
    await settle();
    page.emit("did-fail-load", {}, -102, "refused", "", true);
    await polled();
    expect(asked()).toEqual([RESULT, RESULT]);
    // The hub had not noticed yet that the project's server is gone.
    page.arrive(503);
    await polled();
    expect(asked()).toEqual([RESULT, RESULT, RESULT]);
    page.arrive();
    page.emit("render-process-gone", {}, { reason: "crashed" });
    await settle();
    expect(asked()).toEqual([RESULT, RESULT, RESULT, FIRST]);
  });

  it("is not lost to the page that is being left", async () => {
    const { client, page, press, asked } = await opened();
    client.states["other"] = "stopped";
    await polled();
    press("other");
    page.emit("did-navigate-in-page", {}, `${ORIGIN}${FIRST}pending`, true);
    page.arrive(200, `${ORIGIN}${FIRST}`);
    client.states["other"] = "healthy";
    await polled();
    expect(asked()).toEqual([OTHERS]);
  });

  it("opens its page in the project's own folder when the copy it is about is gone by then", async () => {
    const { client, page, command, asked } = await opened();
    client.stage = "building";
    command({ type: "select-worktree", projectId: "shop", worktreeKey: "feat" });
    await settle();
    page.arrive();
    await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
    Notification.shown = [];
    client.stage = "trying";
    await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
    client.states["shop"] = "stopped";
    await polled();
    page.asked.length = 0;
    Notification.shown[0]!.emit("click");
    client.states["shop"] = "healthy";
    client.copies = [];
    await polled();
    expect(asked()).toEqual([RESULT]);
  });

  type Opened = Awaited<ReturnType<typeof opened>>;
  it.each<[string, string, (at: Opened) => void]>([
    ["another project", "/p/other/app/", ({ command }) => command({ type: "select-repo", projectId: "other" })],
    ["a monitor view", FIRST, ({ command }) => command({ type: "select-section", section: "queue" })],
    ["the other look", DASHBOARD, ({ menu }) => menu("New look (preview)")],
    ["the dashboard", DASHBOARD, ({ menu }) => menu("Open the dashboard")],
    ["the first page", FIRST, ({ menu }) => menu("Open the new pages")],
  ])("gives way when the person picks %s meanwhile", async (_what, opens, pick) => {
    const at = await opened();
    at.client.states["shop"] = "stopped";
    await polled();
    at.press("shop");
    pick(at);
    await settle();
    at.client.states["shop"] = "healthy";
    await polled();
    // From the monitor nothing opens by itself.
    if (at.asked().length === 0) at.command({ type: "select-repo", projectId: "shop" });
    await settle();
    expect(at.asked()).toEqual([opens]);
  });

  it("keeps its page when the person presses its own project while that is away", async () => {
    const { client, command, press, asked } = await opened();
    client.states["shop"] = "stopped";
    await polled();
    press("shop");
    command({ type: "select-repo", projectId: "shop" });
    client.states["shop"] = "healthy";
    await polled();
    expect(asked()).toEqual([RESULT]);
  });

  it("is dropped with a project that is gone", async () => {
    const { client, press, asked } = await opened();
    client.states["other"] = "stopped";
    await polled();
    press("other");
    delete client.states["other"];
    await polled();
    expect(asked()).toEqual([FIRST]);
  });
});

describe("a page under the Guide", () => {
  /** What the page says of itself, through its preload. */
  const says = (covered: unknown, from = ORIGIN, sender = WebContentsView.last.webContents.id) =>
    ipcMain.emit(IPC.pageCovered, { sender: { id: sender }, senderFrame: { origin: from } }, covered);
  /** The result's page is open. */
  async function onResult({ focused = true } = {}) {
    const at = await opened();
    at.page.arrive(200, `${ORIGIN}${RESULT}`);
    BrowserWindow.last.focused = focused;
    /** The result is built again. Answers how many notifications came about it. */
    const readyAgain = async () => {
      at.client.stage = "building";
      await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
      Notification.shown = [];
      at.client.stage = "trying";
      await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
      // The other project's always comes.
      return Notification.shown.length - 1;
    };
    return { ...at, readyAgain, uncovered: () => at.page.sent.filter(([channel]) => channel === IPC.uncoverPage).length };
  }

  it.each([true, false])("is announced, and pressing that uncovers it without loading it again (in front: %s)", async (focused) => {
    const { readyAgain, press, asked, uncovered } = await onResult({ focused });
    says(true);
    expect(await readyAgain()).toBe(1);
    expect(uncovered()).toBe(0);
    press("shop");
    await settle();
    expect([uncovered(), asked()]).toEqual([1, []]);
  });

  it("is not announced while it is in full view, also after the Guide was closed", async () => {
    const { readyAgain } = await onResult();
    expect(await readyAgain()).toBe(0);
    says(true);
    says(false);
    expect(await readyAgain()).toBe(0);
  });

  it("is in full view once it was loaded again", async () => {
    const { page, readyAgain } = await onResult();
    says(true);
    page.arrive(200, `${ORIGIN}${RESULT}`);
    expect(await readyAgain()).toBe(0);
  });

  it("is told of only by the view's own page, from the hub's own address, and only as yes or no", async () => {
    const { readyAgain } = await onResult();
    says(true, "http://127.0.0.1:9999");
    says(true, ORIGIN, BrowserWindow.last.webContents.id);
    says("yes");
    ipcMain.emit(IPC.pageCovered, { sender: { id: WebContentsView.last.webContents.id }, senderFrame: null }, true);
    expect(await readyAgain()).toBe(0);
  });
});

describe("notifications that are turned on again", () => {
  /** Nothing waits yet, and notifications are off. */
  async function off() {
    const at = await opened();
    at.client.stage = "building";
    await vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS);
    Notification.shown = [];
    at.menu("Notifications");
    /** A build of a minute ends now, in both projects. */
    const ends = () => {
      at.client.runs = [{ id: "new", state: "finished", startedAt: new Date(Date.now() - 60_000).toISOString(), seconds: 60 }];
      at.client.stage = "trying";
    };
    return { ...at, ends, on: () => at.menu("Notifications", true), look: () => vi.advanceTimersByTimeAsync(HIDDEN_POLL_MS) };
  }

  it("say nothing of a build that ended before, and the Dock counts it all the same", async () => {
    const { ends, on, look } = await off();
    expect(app.badge).toBe(0);
    ends();
    await vi.advanceTimersByTimeAsync(2_000);
    on();
    await look();
    expect([Notification.shown.length, app.badge]).toEqual([0, 2]);
  });

  it("tell of a build that ended just after, also when that look was already under way", async () => {
    const { client, ends, on, look } = await off();
    let answer = () => {};
    client.held = new Promise((resolve) => (answer = resolve));
    await look();
    on();
    await vi.advanceTimersByTimeAsync(10);
    ends();
    answer();
    await settle();
    expect([Notification.shown.length, app.badge]).toEqual([2, 2]);
  });

  it("stay quiet while they are off, and the Dock counts on", async () => {
    const { ends, look } = await off();
    ends();
    await look();
    expect([Notification.shown.length, app.badge]).toEqual([0, 2]);
  });
});

describe.runIf(process.platform === "darwin")("closing the window in full screen", () => {
  async function closed() {
    await opened();
    const window = BrowserWindow.last;
    window.fullScreen = true;
    window.emit("close", { preventDefault() {} });
    return window;
  }

  it("hides it once full screen has ended", async () => {
    const window = await closed();
    expect(window.visible).toBe(true);
    window.leftFullScreen();
    expect(window.visible).toBe(false);
  });

  it("leaves it open when the person opened it again before that", async () => {
    const window = await closed();
    app.emit("activate");
    window.leftFullScreen();
    expect(window.visible).toBe(true);
  });
});
