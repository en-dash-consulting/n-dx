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
import { recordedTeamId } from "./main/sealed-app.js";
import { parseLaunchOptions } from "./main/launch-options.js";

export const APP_NAME = "n-dx Desktop";

const distDir = dirname(fileURLToPath(import.meta.url));

/**
 * The app's generated package.json, inside the sealed bundle: `package:mac`
 * and `package:win` mark a release-signed build there, and a Developer ID
 * build records its team. Null from a checkout or when it cannot be read.
 */
function appManifest(): unknown {
  if (!app.isPackaged) return null;
  try {
    return JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf-8"));
  } catch (err) {
    console.warn(`n-dx desktop: could not read the app's package.json (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
}

app.setName(APP_NAME);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    applyDockIcon(app, distDir);
    const manifest = appManifest();
    const desktop = new Desktop({
      ndxHome: resolveNdxHome(process.env),
      launch: parseLaunchOptions(process.argv, process.env, process.cwd()),
      env: process.env,
      prefsFile: join(app.getPath("userData"), "desktop-state.json"),
      distDir,
      build: { isPackaged: app.isPackaged, version: app.getVersion(), releaseSigned: isReleaseSignedManifest(manifest), teamId: recordedTeamId(manifest), arch: process.arch },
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
