// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { h } from "preact";
import { act } from "preact/test-utils";
import { SearchOverlay } from "../../../src/viewer/components/search-overlay.js";
import { RexTaskLink } from "../../../src/viewer/components/rex-task-link.js";
import { STATUS_DISPLAY } from "../../../src/viewer/components/prd-tree/status-display.js";
import { cleanupRenderedDiv, renderToDiv } from "../../helpers/preact-test-support.js";

const roots: HTMLDivElement[] = [];
afterEach(() => { for (const root of roots.splice(0)) cleanupRenderedDiv(root); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("shared search and task-link status display", () => {
  it.each(["failing", "cancelled"] as const)("renders the shared glyph and label for %s", async (status) => {
    const display = STATUS_DISPLAY[status];
    const task = { id: status, title: "Task", status };
    const link = renderToDiv(h(RexTaskLink, { task }));
    roots.push(link);
    expect(link.querySelector(`.${display.cssClass}`)?.textContent).toBe(display.icon);
    expect(link.querySelector(".rex-task-link")?.getAttribute("aria-label")).toContain(display.label);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/status" ? { rex: { layout: "v1" } } : {
      query: "Task", count: 1, elapsed_ms: 1,
      results: [{ ...task, itemType: "task", parentChain: [], score: 1, matchedFields: ["title"] }],
    } })));
    // Fake timers, advanced inside act(): the search debounce fires and the
    // fetched results commit within act, so nothing renders outside it (which
    // would arm preact's real after-paint timer past this file's teardown) and
    // no real delay decides whether the result is there yet.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const overlay = renderToDiv(h(SearchOverlay, { visible: true, onClose: vi.fn(), navigateTo: vi.fn() }));
    roots.push(overlay);
    const input = overlay.querySelector("input")!;
    act(() => { input.value = "Task"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { await vi.runAllTimersAsync(); });
    const badge = overlay.querySelector(".search-result-header .status-badge");
    expect(badge?.textContent).toContain(display.label);
    expect(badge?.textContent).toContain(display.icon);
  });
});
