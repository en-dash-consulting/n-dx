/**
 * Electron main-process entry: one window, one instance.
 *
 * Quitting only closes the window. The app owns none of the hub's processes,
 * so the hub, project servers, MCP sessions and agent runs keep running.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { app } from "electron";

import { Desktop } from "./main/desktop.js";
import { applyDockIcon } from "./main/dock-icon.js";
import { resolveNdxHome } from "./main/home.js";
import { parseLaunchOptions } from "./main/launch-options.js";

export const APP_NAME = "n-dx Desktop";

const distDir = dirname(fileURLToPath(import.meta.url));

app.setName(APP_NAME);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    applyDockIcon(app, distDir);
    const desktop = new Desktop({
      ndxHome: resolveNdxHome(process.env),
      launch: parseLaunchOptions(process.argv, process.env, process.cwd()),
      env: process.env,
      prefsFile: join(app.getPath("userData"), "desktop-state.json"),
      distDir,
    });
    app.on("second-instance", () => desktop.focus());
    desktop.start();
  });

  // No <webview>: every web contents is either the shell or the dashboard view.
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.on("window-all-closed", () => app.quit());
}
