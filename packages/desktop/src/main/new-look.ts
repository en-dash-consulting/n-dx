/**
 * Which page a project opens on: the dashboard, or the new pages when the
 * View menu's "New look (preview)" is on. Electron-free, so tests can ask it.
 *
 * A server from before the new pages answers 404 for them, and then the
 * project keeps the dashboard and the user is told once. Any other answer says
 * nothing about its age: the pages are loaded, and a server that is starting
 * or gone is handled as it is for the dashboard.
 */

import { appView } from "../shared/addresses.js";
import { frameQuery, type WindowChrome } from "../shared/window-chrome.js";
import type { HubClient } from "./hub-client.js";

export const OLDER_PROJECT = {
  message: "This project's n-dx is older",
  detail: "It doesn't have the new look yet, so the project opens in the dashboard. Update n-dx for this project to see the new look.",
} as const;

/**
 * Whether a new page the view went to by itself was refused the way an older
 * server refuses it: as unknown (404), or with a sign-in (401), because a page
 * load carries no token. The look's own signed request then tells which.
 */
export const mayBeOlder = (status: number): boolean => status === 404 || status === 401;

/**
 * Whether closing the window only hides it. With the new look on, a Mac app
 * stays in the Dock so a finished build can still call the person back. With
 * it off, and on Windows, closing the window quits as it always did.
 */
export const closeHides = (facts: { platform: string; newLook: boolean; quitting: boolean }): boolean =>
  facts.platform === "darwin" && facts.newLook && !facts.quitting;

export class NewLook {
  readonly #frame: string;
  readonly #sayOlder: () => void;
  readonly #older = new Set<string>();

  constructor(chrome: WindowChrome["kind"], sayOlder: () => void) {
    this.#frame = frameQuery(chrome);
    this.#sayOlder = sayOlder;
  }

  /** One of the new pages as a view to load: the home, or the one `page` names. */
  pageView(page = "/"): string {
    return appView(this.#frame, page);
  }

  /**
   * The view to load for a project, or undefined for the dashboard's own landing page.
   *
   * @param replaced whether another load took over while the server was asked: then nothing is said or marked.
   */
  async viewFor(client: Pick<HubClient, "appPages">, projectId: string, replaced: () => boolean = () => false): Promise<string | undefined> {
    const { status } = await client.appPages(projectId);
    if (status !== 404) {
      // Only an answer with the pages proves they exist; a server that is starting or gone keeps its mark.
      if (status >= 200 && status < 300) this.#older.delete(projectId);
      return this.pageView();
    }
    if (!this.#older.has(projectId) && !replaced()) {
      this.#older.add(projectId);
      this.#sayOlder();
    }
    return undefined;
  }

  /** Whether this project was last found to have no new pages. */
  isOlder(projectId: string): boolean {
    return this.#older.has(projectId);
  }

  /** The user asked for the new pages by name, or they were just shown: say it again if there are none later. */
  forget(projectId: string): void {
    this.#older.delete(projectId);
  }
}
