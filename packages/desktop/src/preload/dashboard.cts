/**
 * Dashboard view preload: reports the dashboard's resolved theme so the shell
 * around it can follow, and whether one of the new pages is covered, so a
 * notification about it isn't held back. Exposes nothing to the page and
 * injects no UI.
 *
 * The dashboard keys every stylesheet on `data-theme` ("light" | "dark") on
 * <html> (packages/web/src/viewer/components/theme-toggle.ts), resolving
 * "system" itself, so that attribute is watched. The new pages set it too, and
 * `data-page-covered` while their Guide or sidebar lies over the page; they
 * close it on the event this sends them (packages/app/src/frame.ts; the root's
 * tests/unit/desktop-needs-parity.test.js holds the names together).
 * The channels are restated from `IPC` (src/shared/ipc.ts);
 * tests/unit/ipc-and-preloads.test.ts holds the two together.
 */

import { ipcRenderer } from "electron";

const DASHBOARD_THEME = "ndx-desktop:dashboard-theme";
const PAGE_COVERED = "ndx-desktop:page-covered";
const UNCOVER_PAGE = "ndx-desktop:uncover-page";

const COVERED = "data-page-covered";
const UNCOVER = "ndx-uncover-page";

let last: string | null = null;
/** The window takes every page that arrives for one in full view. */
let lastCovered = false;

function report(): void {
  const theme = document.documentElement?.getAttribute("data-theme") ?? null;
  if ((theme === "light" || theme === "dark") && theme !== last) {
    last = theme;
    ipcRenderer.send(DASHBOARD_THEME, theme);
  }
  const covered = document.documentElement?.hasAttribute(COVERED) ?? false;
  if (covered !== lastCovered) {
    lastCovered = covered;
    ipcRenderer.send(PAGE_COVERED, covered);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  report();
  new MutationObserver(report).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", COVERED] });
});

ipcRenderer.on(UNCOVER_PAGE, () => {
  document.dispatchEvent(new Event(UNCOVER));
});
