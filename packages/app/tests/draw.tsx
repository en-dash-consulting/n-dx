import "./browser.js";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { AppState } from "../src/contract.js";
import type { AppStore } from "../src/domain/app.js";
import { storeOf } from "../src/source/store.js";
import { session, START, type Session } from "../src/ui/session.js";
import { AppWindow } from "../src/ui/window.js";

/* The whole app in jsdom, for tests of what a person finds on a page. */

export interface Drawn {
  page: HTMLElement;
  store: AppStore;
  /** What the buttons of a part of the page say. */
  buttons: (within?: string) => string[];
  press: (name: string) => Promise<void>;
  close: () => Promise<void>;
}

export async function draw(state: AppState, path = "/", remembered: Partial<Session> = {}): Promise<Drawn> {
  session.set({ ...START, ...remembered });
  const page = document.body.appendChild(document.createElement("div"));
  const store = await storeOf(state), root = createRoot(page);
  await act(async () => root.render(<AppWindow store={store} said={state} basename="" initialPath={path} />));
  const named = (b: Element) => b.getAttribute("aria-label") ?? b.textContent ?? "";
  return {
    page, store,
    buttons: (within = "main") => [...page.querySelectorAll(`${within} button, ${within} a.nx-btn`)].map(named),
    press: async (name) => {
      const button = [...page.querySelectorAll("button")].find((b) => named(b) === name);
      if (!button) throw new Error(`no button named ${name}`);
      await act(async () => button.click());
    },
    close: async () => {
      await act(async () => root.unmount());
      page.remove();
    },
  };
}
