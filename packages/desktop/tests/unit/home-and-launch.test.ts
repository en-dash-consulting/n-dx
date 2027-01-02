import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_HUB_PORT, readAuthToken, readConfiguredHubPort, readHubPid, resolveNdxHome } from "../../src/main/home.js";
import { parseLaunchOptions } from "../../src/main/launch-options.js";
import { loadPrefs, parsePrefs, savePrefs } from "../../src/main/prefs.js";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "ndx-desktop-home-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("resolveNdxHome (twin of packages/core/layout.js)", () => {
  const none = () => false;

  it("prefers $NDX_HOME, then $N_DX_HOME", () => {
    expect(resolveNdxHome({ NDX_HOME: "/a", N_DX_HOME: "/b" }, "/home", none)).toBe("/a");
    expect(resolveNdxHome({ N_DX_HOME: "/b" }, "/home", none)).toBe("/b");
  });

  it("uses whichever of ~/.ndx and ~/.n-dx exists, ~/.ndx first", () => {
    expect(resolveNdxHome({}, "/home", (p) => p === join("/home", ".n-dx"))).toBe(join("/home", ".n-dx"));
    expect(resolveNdxHome({}, "/home", () => true)).toBe(join("/home", ".ndx"));
  });

  it("defaults to ~/.ndx and ignores empty overrides", () => {
    expect(resolveNdxHome({ NDX_HOME: "" }, "/home", none)).toBe(join("/home", ".ndx"));
  });

  it("checks real directories by default", () => {
    const home = tempDir();
    mkdirSync(join(home, ".n-dx"));
    expect(resolveNdxHome({}, home)).toBe(join(home, ".n-dx"));
  });
});

describe("hub files", () => {
  it("reads the token trimmed, and null when absent or blank", () => {
    const home = tempDir();
    expect(readAuthToken(home)).toBeNull();
    writeFileSync(join(home, "auth.token"), "  \n");
    expect(readAuthToken(home)).toBeNull();
    writeFileSync(join(home, "auth.token"), "secret-token\n");
    expect(readAuthToken(home)).toBe("secret-token");
  });

  it("reads hub.pid and rejects malformed records", () => {
    const home = tempDir();
    expect(readHubPid(home)).toBeNull();
    writeFileSync(join(home, "hub.pid"), JSON.stringify({ pid: 42, port: 3200, startedAt: "x" }));
    expect(readHubPid(home)).toEqual({ pid: 42, port: 3200 });
    writeFileSync(join(home, "hub.pid"), JSON.stringify({ pid: "42", port: 3200 }));
    expect(readHubPid(home)).toBeNull();
    writeFileSync(join(home, "hub.pid"), "{not json");
    expect(readHubPid(home)).toBeNull();
  });

  it("reads hub.port from config.json, else 3117", () => {
    const home = tempDir();
    expect(readConfiguredHubPort(home)).toBe(DEFAULT_HUB_PORT);
    writeFileSync(join(home, "config.json"), JSON.stringify({ hub: { port: 4123 } }));
    expect(readConfiguredHubPort(home)).toBe(4123);
    writeFileSync(join(home, "config.json"), JSON.stringify({ hub: { port: 70000 } }));
    expect(readConfiguredHubPort(home)).toBe(DEFAULT_HUB_PORT);
  });
});

describe("parseLaunchOptions", () => {
  it("reads --project and --hub-port in both spellings, resolving the directory", () => {
    expect(parseLaunchOptions(["electron", "dist/main.js", "--", "--project", "repo", "--hub-port=4000"], {}, "/work")).toEqual({
      projectDir: resolve("/work", "repo"),
      hubPort: 4000,
      problems: [],
    });
    expect(parseLaunchOptions(["--project=/abs/repo", "--hub-port", "4001"], {}, "/work")).toMatchObject({ projectDir: "/abs/repo", hubPort: 4001 });
  });

  it("falls back to the environment, flags winning", () => {
    const env = { NDX_DESKTOP_PROJECT: "/env/repo", NDX_DESKTOP_HUB_PORT: "4100" };
    expect(parseLaunchOptions([], env, "/work")).toEqual({ projectDir: "/env/repo", hubPort: 4100, problems: [] });
    expect(parseLaunchOptions(["--project", "/flag"], env, "/work").projectDir).toBe("/flag");
  });

  it("names unusable values instead of guessing", () => {
    const parsed = parseLaunchOptions(["--project", "--hub-port", "abc"], {}, "/work");
    expect(parsed.projectDir).toBeNull();
    expect(parsed.hubPort).toBeNull();
    expect(parsed.problems).toHaveLength(2);
  });
});

describe("prefs", () => {
  it("round-trips the selection, sidebar state, All runs grouping, chosen ndx, update checks, install mode, the hub to resume and the look", () => {
    const file = join(tempDir(), "nested", "desktop-state.json");
    expect(loadPrefs(file)).toEqual({ sidebarOpen: true, selection: null, grouping: "status", ndxBin: null, updateChecks: true, installUpdates: "auto", resumeHub: false, resumeHubPort: null, newLook: false, notifications: true });
    const prefs = {
      sidebarOpen: false,
      selection: { projectId: "app", worktreeKey: "k" },
      grouping: "repo" as const,
      ndxBin: resolve("/opt/bin/ndx"),
      updateChecks: false,
      installUpdates: "ask" as const,
      resumeHub: true,
      resumeHubPort: 4555,
      newLook: true,
      notifications: false,
    };
    savePrefs(file, prefs);
    expect(loadPrefs(file)).toEqual(prefs);
  });

  it("keeps the stopped hub's port with the resume flag, and still reads a file with the flag alone", () => {
    expect(parsePrefs({ resumeHub: true })).toMatchObject({ resumeHub: true, resumeHubPort: null });
    expect(parsePrefs({ resumeHub: true, resumeHubPort: 4555 })).toMatchObject({ resumeHub: true, resumeHubPort: 4555 });
    expect(parsePrefs({ resumeHub: false, resumeHubPort: 4555 })).toMatchObject({ resumeHub: false, resumeHubPort: null });
    expect(parsePrefs({ resumeHub: true, resumeHubPort: 70000 })).toMatchObject({ resumeHub: true, resumeHubPort: null });
  });

  it("repairs malformed fields field by field", () => {
    expect(
      parsePrefs({ sidebarOpen: "yes", selection: { projectId: "a", worktreeKey: 3 }, grouping: "colour", ndxBin: "relative/ndx", updateChecks: "no", installUpdates: "sometimes", resumeHub: 1 }),
    ).toEqual({
      sidebarOpen: true,
      selection: { projectId: "a", worktreeKey: null },
      grouping: "status",
      ndxBin: null,
      updateChecks: true,
      installUpdates: "auto",
      resumeHub: false,
      resumeHubPort: null,
      newLook: false,
      notifications: true,
    });
    expect(parsePrefs({ selection: { projectId: "" } }).selection).toBeNull();
    expect(parsePrefs("junk")).toEqual({ sidebarOpen: true, selection: null, grouping: "status", ndxBin: null, updateChecks: true, installUpdates: "auto", resumeHub: false, resumeHubPort: null, newLook: false, notifications: true });
  });

  it("means the dashboard in a file from before the new look, or with anything but a plain yes", () => {
    expect(parsePrefs({ sidebarOpen: false }).newLook).toBe(false);
    expect(parsePrefs({ newLook: "yes" }).newLook).toBe(false);
    expect(parsePrefs({ newLook: true }).newLook).toBe(true);
  });
});
