/**
 * The window these pages fill in n-dx Desktop. It has no title bar of its own,
 * so the top bar here drags it and leaves room for its buttons: on the left on
 * a Mac, on the right on Windows (packages/desktop/src/shared/window-chrome.ts
 * `frameQuery`). A page in a browser is told nothing and looks as it always does.
 */
export interface Frame {
  kind: "mac" | "windows";
  /** How many pixels of the top bar the buttons take. */
  inset: number;
}

const KEPT = "ndx-app:frame";
/** No window has buttons wider than this, so a larger number is not one of ours. */
const WIDEST = 400;

/** The frame a query names, or undefined when it names none. */
export function frameIn(search: string): Frame | undefined {
  const asked = new URLSearchParams(search), kind = asked.get("chrome"), inset = Number(asked.get("inset"));
  if (kind !== "mac" && kind !== "windows") return undefined;
  return Number.isInteger(inset) && inset > 0 && inset <= WIDEST ? { kind, inset } : undefined;
}

/**
 * Reads the frame from the address and fits the page to it. Only the first
 * address says it: the router drops the query, and another project's link or a
 * reload has none. So it is kept for as long as this window is open.
 */
export function wearFrame(): void {
  let { search } = window.location;
  try {
    if (frameIn(search)) sessionStorage.setItem(KEPT, search);
    else search = sessionStorage.getItem(KEPT) ?? "";
  } catch {
    // Storage is blocked: this page still knows its frame, and a reload of it may not.
  }
  const frame = frameIn(search), page = document.documentElement;
  if (!frame) return;
  page.dataset["chrome"] = frame.kind;
  page.style.setProperty("--window-buttons", `${frame.inset}px`);
}

/*
 * A page can be open and not seen. The window says nothing about the page a
 * person is looking at, so it has to know. Its preload reads the attribute and
 * sends the event when a notification about the page was pressed
 * (packages/desktop/src/preload/dashboard.cts).
 */
const COVERED = "data-page-covered", UNCOVER = "ndx-uncover-page";

export const sayCovered = (covered: boolean): void => void document.documentElement.toggleAttribute(COVERED, covered);

/** Told when the page is asked for, until the answer is called. */
export function onUncover(told: () => void): () => void {
  document.addEventListener(UNCOVER, told);
  return () => document.removeEventListener(UNCOVER, told);
}
