import { describe, expect, it, vi } from "vitest";

import { installsWithSquirrel, updateSource, UPDATE_FEED_ENV, type UpdateSourceInput } from "../../src/shared/update-model.js";
import { updateMenuItems, type UpdateMenuInput } from "../../src/main/update-menu.js";

const MAC: UpdateSourceInput = { isPackaged: true, releaseSigned: false, arch: "arm64", platform: "darwin", env: {} };

function menuFor(input: UpdateSourceInput, overrides: Partial<UpdateMenuInput> = {}) {
  const source = updateSource(input);
  return updateMenuItems({
    status: null,
    checking: false,
    available: source.kind === "feed",
    installsWithSquirrel: installsWithSquirrel(source),
    autoChecks: true,
    installMode: "auto",
    updateNow: vi.fn(),
    check: vi.fn(),
    notNow: vi.fn(),
    setAutoChecks: vi.fn(),
    setInstallMode: vi.fn(),
    ...overrides,
  });
}

const labels = (items: ReturnType<typeof updateMenuItems>) => items.map((item) => item.label);

describe("update menu", () => {
  it("offers no install choice on an unsigned Mac build, which installs through the browser", () => {
    const items = menuFor(MAC);
    expect(labels(items)).toEqual(["Check for Updates…", "Check for Updates Automatically"]);
    expect(items[1]).toMatchObject({ type: "checkbox", checked: true, enabled: true });
  });

  it.each([
    ["a release-signed Mac build", { ...MAC, releaseSigned: true }],
    ["an unsigned Mac build reading a local test feed", { ...MAC, env: { [UPDATE_FEED_ENV]: "http://127.0.0.1:8080/darwin-arm64.json" } }],
  ])("offers the install choice on %s, which installs through Squirrel", (_name, input) => {
    const setInstallMode = vi.fn();
    const items = menuFor(input, { installMode: "ask", setInstallMode });
    expect(labels(items)).toEqual(["Check for Updates…", "Check for Updates Automatically", "Install Updates"]);
    const submenu = items[2].submenu ?? [];
    expect(submenu.map((item) => [item.label, item.type, item.checked])).toEqual([
      ["Automatically When Agents Are Quiet", "radio", false],
      ["Ask Me First", "radio", true],
    ]);
    submenu[0].click?.({ checked: true });
    expect(setInstallMode).toHaveBeenCalledWith("auto");
  });

  it("offers neither automatic checks nor an install choice to a copy without a feed", () => {
    const items = menuFor({ ...MAC, isPackaged: false });
    expect(labels(items)).toEqual(["Check for Updates…", "Check for Updates Automatically"]);
    expect(items[1].enabled).toBe(false);
  });

  it("shows an update in progress and its choices", () => {
    const items = menuFor({ ...MAC, releaseSigned: true }, { status: { version: "1.2.0", text: "", canUpdateNow: true, canPutOff: true }, checking: true });
    expect(labels(items)).toEqual(["Install Update 1.2.0…", "Update to 1.2.0…", "Not Now — Update Tomorrow", "Check for Updates Automatically", "Install Updates"]);
    expect(items[1].enabled).toBe(false);
  });
});
