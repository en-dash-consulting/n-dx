import "./browser.js";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { AppState } from "../src/contract.js";
import type { AppStore } from "../src/domain/app.js";
import { followHub } from "../src/source/hub.js";
import { follow, type Live } from "../src/source/live.js";
import { fixture } from "../src/source/fixture.js";
import { openRecords } from "../src/source/store.js";
import { session, START, type Session } from "../src/ui/session.js";
import { AppWindow } from "../src/ui/window.js";
import { fakeServer, type FakeServer } from "./fake/server.js";

/* The whole app in jsdom over a fake server, for tests of what a person finds on a page. */

export interface Drawn {
  page: HTMLElement;
  store: AppStore;
  server: FakeServer;
  live: Live;
  /** What the buttons of a part of the page say. */
  buttons: (within?: string) => string[];
  press: (name: string) => Promise<void>;
  /** Goes where a link of this name goes. */
  follow: (name: string) => Promise<void>;
  /** Reads the answer again, as the page does by itself after a while. */
  look: () => Promise<void>;
  close: () => Promise<void>;
}

/** The name a person hears: the label, or else the words, without what is hidden from them. */
export const named = (b: Element) => {
  const said = b.cloneNode(true) as Element;
  said.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return b.getAttribute("aria-label") ?? said.textContent!.trim();
};

/** Draws the app over a server. It waits for the first answer unless the server holds it back. */
export async function drawOver(server: FakeServer, path = "/", remembered: Partial<Session> = {}, project = ""): Promise<Drawn> {
  session.set({ ...START, ...remembered });
  const page = document.body.appendChild(document.createElement("div"));
  const live = follow(await openRecords(), { fetch: server.fetch, project, signedOut: () => false, reloadFor: () => false });
  const hub = followHub({ fetch: server.fetch, project });
  const root = createRoot(page);
  await act(async () => {
    live.start();
    hub.start();
    root.render(<AppWindow live={live} hub={hub} basename="" initialPath={path} />);
  });
  return {
    page, server, live, store: live.store,
    buttons: (within = "main") => [...page.querySelectorAll(`${within} button, ${within} a.nx-btn`)].map(named),
    press: async (name) => {
      const button = [...page.querySelectorAll("button")].find((b) => named(b) === name);
      if (!button) throw new Error(`no button named ${name}`);
      await act(async () => button.click());
    },
    look: () => act(async () => void await Promise.all([live.look(), hub.look()])),
    follow: async (name) => {
      const link = [...page.querySelectorAll("a")].find((a) => named(a) === name);
      if (!link) throw new Error(`no link named ${name}`);
      await act(async () => link.click());
    },
    close: async () => {
      live.stop();
      hub.stop();
      await act(async () => root.unmount());
      page.remove();
    },
  };
}

export async function draw(state: AppState, path = "/", remembered: Partial<Session> = {}): Promise<Drawn> {
  const drawn = await drawOver(fakeServer(state), path, remembered);
  // Before the first answer there is only an outline, and these tests are about the pages.
  await drawn.look();
  return drawn;
}

/** The fixture with some fields of one record changed. */
export const changed = (id: string, fields: Record<string, unknown>, state = fixture): AppState => ({
  ...state, nodes: state.nodes.map((n) => (n.id === id ? { ...n, ...fields } : n)),
});

/** A promise a test settles when it is ready. */
export const gate = () => {
  let open = () => undefined as void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { open, opened };
};
