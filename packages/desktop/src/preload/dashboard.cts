/**
 * Dashboard view preload: reports the dashboard's resolved theme so the shell
 * around it can follow. Exposes nothing to the page and injects no UI.
 *
 * The dashboard keys every stylesheet on `data-theme` ("light" | "dark") on
 * <html> (packages/web/src/viewer/components/theme-toggle.ts), resolving
 * "system" itself, so that attribute is the one thing watched.
 * The channel is restated from `IPC.dashboardTheme` (src/shared/ipc.ts);
 * tests/unit/preload-parity.test.ts holds the two together.
 */

import { ipcRenderer } from "electron";

const DASHBOARD_THEME = "ndx-desktop:dashboard-theme";

let last: string | null = null;

function report(): void {
  const theme = document.documentElement?.getAttribute("data-theme") ?? null;
  if ((theme === "light" || theme === "dark") && theme !== last) {
    last = theme;
    ipcRenderer.send(DASHBOARD_THEME, theme);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  report();
  new MutationObserver(report).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
});
