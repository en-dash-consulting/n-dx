/**
 * The window frame per platform. Pure, so the choice is tested on every OS.
 *
 * - macOS: the title strip runs under the traffic lights (`hiddenInset`), and
 *   the strip leaves 78 px on the left for them.
 * - Windows: the frame is hidden and Windows draws its own minimize, maximize
 *   and close buttons over the strip's right end (`titleBarOverlay`), in the
 *   strip's colours, so they follow the theme. The strip leaves room for them
 *   on the right.
 * - Anything else keeps the system's own frame above the strip.
 */

import type { Theme } from "./ipc.js";
import { TITLE_STRIP_HEIGHT } from "./layout.js";

/** The strip's background and dim text, from the dashboard's tokens.css (`--bg-surface`, `--text-dim`). */
export const OVERLAY_COLORS: Record<Theme, { color: string; symbolColor: string }> = {
  dark: { color: "#151829", symbolColor: "#9ea3bc" },
  light: { color: "#ffffff", symbolColor: "#5c6078" },
};

export interface TitleBarOverlay {
  color: string;
  symbolColor: string;
  height: number;
}

export type WindowChrome =
  | { kind: "mac"; titleBarStyle: "hiddenInset"; trafficLightPosition: { x: number; y: number } }
  | { kind: "windows"; titleBarStyle: "hidden"; titleBarOverlay: TitleBarOverlay }
  | { kind: "system" };

/** One pixel short of the strip, so the strip's bottom border runs under the buttons too. */
export function titleBarOverlay(theme: Theme): TitleBarOverlay {
  return { ...OVERLAY_COLORS[theme], height: TITLE_STRIP_HEIGHT - 1 };
}

export function windowChrome(platform: string, theme: Theme): WindowChrome {
  if (platform === "darwin") return { kind: "mac", titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 13 } };
  if (platform === "win32") return { kind: "windows", titleBarStyle: "hidden", titleBarOverlay: titleBarOverlay(theme) };
  return { kind: "system" };
}

/** The `BrowserWindow` options for a chrome: none for the system frame. */
export function windowChromeOptions(chrome: WindowChrome): Record<string, unknown> {
  if (chrome.kind === "mac") return { titleBarStyle: chrome.titleBarStyle, trafficLightPosition: chrome.trafficLightPosition };
  if (chrome.kind === "windows") return { titleBarStyle: chrome.titleBarStyle, titleBarOverlay: chrome.titleBarOverlay };
  return {};
}
