import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TITLE_STRIP_HEIGHT } from "../../src/shared/layout.js";
import { OVERLAY_COLORS, titleBarOverlay, windowChrome, windowChromeOptions } from "../../src/shared/window-chrome.js";

const PKG = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(PKG, path), "utf-8").replace(/\r\n/g, "\n");

describe("windowChrome", () => {
  it("keeps the Mac frame exactly as it was: the strip under the traffic lights", () => {
    expect(windowChromeOptions(windowChrome("darwin", "dark"))).toEqual({ titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 13 } });
  });

  it("gives Windows its own caption buttons over the strip, in the strip's colours", () => {
    for (const theme of ["dark", "light"] as const) {
      expect(windowChromeOptions(windowChrome("win32", theme))).toEqual({
        titleBarStyle: "hidden",
        titleBarOverlay: { ...OVERLAY_COLORS[theme], height: TITLE_STRIP_HEIGHT - 1 },
      });
    }
    expect(titleBarOverlay("light")).not.toEqual(titleBarOverlay("dark"));
  });

  it("leaves any other system its own frame", () => {
    expect(windowChrome("linux", "dark")).toEqual({ kind: "system" });
    expect(windowChromeOptions(windowChrome("linux", "dark"))).toEqual({});
  });

  it("draws the overlay in the dashboard's own --bg-surface and --text-dim", () => {
    const tokens = read("../web/src/viewer/styles/tokens.css");
    for (const theme of ["dark", "light"] as const) {
      const block = new RegExp(`\\[data-theme="${theme}"\\] \\{([^}]*)\\}`).exec(tokens)?.[1] ?? "";
      expect(block, theme).toContain(`--bg-surface: ${OVERLAY_COLORS[theme].color};`);
      expect(block, theme).toContain(`--text-dim: ${OVERLAY_COLORS[theme].symbolColor};`);
    }
  });
});

describe("the shell's title strip", () => {
  const css = read("src/renderer/shell.css");

  it("clears the traffic lights only on a Mac and Windows' buttons only on Windows", () => {
    expect(css).toMatch(/:root\[data-chrome="mac"\] \.strip \{[^}]*padding-left: 78px;/);
    expect(css).toMatch(/:root\[data-chrome="windows"\] \.strip \{[^}]*padding-right: calc\([^;]*env\(titlebar-area-width/);
    const base = /\n\.strip \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(base).not.toContain("78px");
  });

  it("is told which frame it sits in by the main process", () => {
    expect(read("src/main/desktop.ts")).toContain('{ query: { chrome: this.#chrome.kind } }');
    expect(read("src/renderer/shell.ts")).toContain('document.documentElement.dataset.chrome = new URLSearchParams(location.search).get("chrome")');
  });
});
