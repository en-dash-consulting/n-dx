/** The preload of the view that shows the dashboard or the new pages, over a stand-in for its window. */
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { expect, it } from "vitest";

import { IPC } from "../../src/shared/ipc.js";

const SOURCE = readFileSync(join(import.meta.dirname, "..", "..", "src", "preload", "dashboard.cts"), "utf-8");

/** Runs it on a page with these attributes on its root. */
function load(attributes: Record<string, string>) {
  const sent: unknown[][] = [], heard: string[] = [], told = new Map<string, () => void>();
  let changed = () => {};
  const ipcRenderer = { send: (...message: unknown[]) => sent.push(message), on: (channel: string, tell: () => void) => told.set(channel, tell) };
  const page = {
    window: { addEventListener: (_: string, ready: () => void) => ready() },
    document: {
      documentElement: { getAttribute: (name: string) => attributes[name] ?? null, hasAttribute: (name: string) => name in attributes },
      dispatchEvent: (event: Event) => heard.push(event.type),
    },
    MutationObserver: class {
      constructor(tell: () => void) {
        changed = tell;
      }
      observe() {}
    },
  };
  const script = stripTypeScriptTypes(SOURCE).replace(/^import (.*) from "electron";$/m, "const $1 = electron;");
  new Function("electron", ...Object.keys(page), script)({ ipcRenderer }, ...Object.values(page));
  const change = (now: Record<string, string>) => {
    for (const name of Object.keys(attributes)) delete attributes[name];
    Object.assign(attributes, now);
    changed();
  };
  return { sent, heard, told, change };
}

it("says when the page is covered and when it can be seen again, each once", () => {
  const { sent, change } = load({ "data-theme": "dark" });
  change({ "data-theme": "dark", "data-page-covered": "" });
  change({ "data-theme": "light", "data-page-covered": "" });
  change({ "data-theme": "light" });
  expect(sent).toEqual([[IPC.dashboardTheme, "dark"], [IPC.pageCovered, true], [IPC.dashboardTheme, "light"], [IPC.pageCovered, false]]);
});

it("passes on that the page is to be uncovered", () => {
  const { heard, told } = load({});
  told.get(IPC.uncoverPage)!();
  expect(heard).toEqual(["ndx-uncover-page"]);
});
