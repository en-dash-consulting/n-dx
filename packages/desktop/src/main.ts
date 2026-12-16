/**
 * Electron main-process entry: one window, one instance.
 *
 * Quitting only closes the window. The app owns none of the hub's processes,
 * so the hub, project servers, MCP sessions and agent runs keep running.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { app } from "electron";

import { isReleaseSignedManifest } from "./shared/update-model.js";
import { Desktop } from "./main/desktop.js";
import { applyDockIcon } from "./main/dock-icon.js";
import { resolveNdxHome } from "./main/home.js";
import { parseLaunchOptions } from "./main/launch-options.js";

export const APP_NAME = "n-dx Desktop";

const distDir = dirname(fileURLToPath(import.meta.url));

/** `package:mac` marks a Developer ID build in the app's generated package.json, inside the sealed bundle. */
function releaseSigned(): boolean {
  if (!app.isPackaged) return false;
  try {
    return isReleaseSignedManifest(JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf-8")));
  } catch (err) {
    console.warn(`n-dx desktop: could not read the app's package.json (${err instanceof Error ? err.message : String(err)})`);
    return false;
  }
}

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
      build: { isPackaged: app.isPackaged, version: app.getVersion(), releaseSigned: releaseSigned(), arch: process.arch },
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
