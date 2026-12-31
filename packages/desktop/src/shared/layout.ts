/**
 * Window geometry shared by the main process (which places the dashboard
 * view) and the shell renderer (which draws the strip and sidebar around it).
 * One copy, so the view never drifts off the edge the shell paints.
 */

/** Height of the title strip that carries the traffic lights and shell controls. */
export const TITLE_STRIP_HEIGHT = 40;

/** Width of the expanded sidebar. Collapsed, it takes no width at all. */
export const SIDEBAR_WIDTH = 260;

/**
 * Where the view goes while it shows the new pages, which bring their own top
 * bar and sidebar: the whole content area. Hidden, it waits below the window:
 * the page's drag regions may still count while it is hidden, and over the
 * monitor they would take the presses meant for the shell's controls.
 */
export function wholeWindowBounds(width: number, height: number, visible: boolean): { x: number; y: number; width: number; height: number } {
  return { x: 0, y: visible ? 0 : height, width, height };
}

/** Where the dashboard view goes inside a window content area of `width` × `height`. */
export function dashboardBounds(
  width: number,
  height: number,
  sidebarOpen: boolean,
): { x: number; y: number; width: number; height: number } {
  const x = sidebarOpen ? SIDEBAR_WIDTH : 0;
  return {
    x,
    y: TITLE_STRIP_HEIGHT,
    width: Math.max(0, width - x),
    height: Math.max(0, height - TITLE_STRIP_HEIGHT),
  };
}
