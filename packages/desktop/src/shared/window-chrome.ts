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

/** The new pages' top bar, from the app's own colors (packages/app/src/domain/brand.ts `bar`). */
export const PAGE_BAR_COLORS: Record<Theme, string> = { dark: "#0a0c17", light: "#f1f3f9" };

/** The new pages' top bar is 2.9rem high (packages/app/src/ui/css/frame.css). */
const PAGE_BAR_HEIGHT = 46;

/** Room the frame's own buttons take: from the left edge on a Mac, from the right on Windows (its three buttons at 100% scale). */
export const BUTTONS_INSET = { mac: 78, windows: 138 } as const;

/**
 * The frame facts the new pages read from their address, so their top bar
 * leaves room for the buttons and drags the window. Empty for the system's own
 * frame, which has its buttons and its drag area above the page.
 */
export function frameQuery(kind: WindowChrome["kind"]): string {
  return kind === "system" ? "" : `chrome=${kind}&inset=${BUTTONS_INSET[kind]}`;
}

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
export function titleBarOverlay(theme: Theme, pageFills = false): TitleBarOverlay {
  if (pageFills) return { color: PAGE_BAR_COLORS[theme], symbolColor: OVERLAY_COLORS[theme].symbolColor, height: PAGE_BAR_HEIGHT - 1 };
  return { ...OVERLAY_COLORS[theme], height: TITLE_STRIP_HEIGHT - 1 };
}

/** Where the Mac's traffic lights sit: in the middle of the shell's strip, or of the new pages' taller bar. */
export function trafficLights(pageFills: boolean): { x: number; y: number } {
  return { x: 14, y: pageFills ? 16 : 13 };
}

export function windowChrome(platform: string, theme: Theme): WindowChrome {
  if (platform === "darwin") return { kind: "mac", titleBarStyle: "hiddenInset", trafficLightPosition: trafficLights(false) };
  if (platform === "win32") return { kind: "windows", titleBarStyle: "hidden", titleBarOverlay: titleBarOverlay(theme) };
  return { kind: "system" };
}

/** The `BrowserWindow` options for a chrome: none for the system frame. */
export function windowChromeOptions(chrome: WindowChrome): Record<string, unknown> {
  if (chrome.kind === "mac") return { titleBarStyle: chrome.titleBarStyle, trafficLightPosition: chrome.trafficLightPosition };
  if (chrome.kind === "windows") return { titleBarStyle: chrome.titleBarStyle, titleBarOverlay: chrome.titleBarOverlay };
  return {};
}
