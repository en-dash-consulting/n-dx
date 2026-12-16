/**
 * Show Rex in the Dock when the app runs from a source checkout on a Mac.
 *
 * A packaged app carries its icon in the bundle; only `electron dist/main.js`
 * shows Electron's own. The PNG is `build/icon.png` (see scripts/make-icon.mjs),
 * next to `dist/`. A missing file is not an error: the app just keeps its icon.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

export interface DockHost {
  dock?: { setIcon(image: string): void };
}

/** The icon file for a built checkout, whose entry point is `<pkg>/dist/main.js`. */
export function dockIconPath(distDir: string): string {
  return join(distDir, "..", "build", "icon.png");
}

/** @returns true when the icon was set. */
export function applyDockIcon(
  app: DockHost,
  distDir: string,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): boolean {
  if (platform !== "darwin" || !app.dock) return false;
  const icon = dockIconPath(distDir);
  if (!exists(icon)) return false;
  app.dock.setIcon(icon);
  return true;
}
