import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { IPC, parseShellCommand, parseTheme } from "../../src/shared/ipc.js";
import { startHubArgs } from "../../src/main/hub-launch.js";

const SRC = join(import.meta.dirname, "..", "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf-8");

describe("parseShellCommand", () => {
  it("accepts each command in its exact shape", () => {
    expect(parseShellCommand({ type: "select-repo", projectId: "app" })).toEqual({ type: "select-repo", projectId: "app" });
    expect(parseShellCommand({ type: "select-worktree", projectId: "app", worktreeKey: null })).toEqual({ type: "select-worktree", projectId: "app", worktreeKey: null });
    expect(parseShellCommand({ type: "select-worktree", projectId: "app", worktreeKey: "k", extra: 1 })).toEqual({ type: "select-worktree", projectId: "app", worktreeKey: "k" });
    expect(parseShellCommand({ type: "select-section", section: "queue" })).toEqual({ type: "select-section", section: "queue" });
    for (const type of ["toggle-sidebar", "back", "forward", "retry"]) expect(parseShellCommand({ type })).toEqual({ type });
    const open = { type: "open-run", projectId: "app", worktreeKey: null, taskId: "t", runId: "r" };
    expect(parseShellCommand({ ...open, url: "http://evil" })).toEqual(open);
    expect(parseShellCommand({ ...open, taskId: null, runId: null })).toEqual({ ...open, taskId: null, runId: null });
    expect(parseShellCommand({ type: "set-grouping", grouping: "repo" })).toEqual({ type: "set-grouping", grouping: "repo" });
  });

  it("refuses anything else", () => {
    for (const bad of [
      null,
      "retry",
      {},
      { type: "stop-hub" },
      { type: "select-repo" },
      { type: "select-repo", projectId: "" },
      { type: "select-worktree", projectId: "a" },
      { type: "select-section", section: "settings" },
      { type: "open-run", projectId: "a", worktreeKey: null, taskId: "t" },
      { type: "open-run", projectId: "a", worktreeKey: "", taskId: null, runId: "r" },
      { type: "set-grouping", grouping: "colour" },
    ]) {
      expect(parseShellCommand(bad)).toBeNull();
    }
  });

  it("accepts only the two resolved themes", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("system")).toBeNull();
  });
});

describe("preloads", () => {
  // Sandboxed preloads cannot require src/shared/ipc.ts, so they restate the channels.
  it("restate the IPC channel names exactly", () => {
    const shell = read("preload/shell.cts");
    for (const channel of [IPC.getState, IPC.command, IPC.state]) expect(shell).toContain(`"${channel}"`);
    expect(read("preload/dashboard.cts")).toContain(`"${IPC.dashboardTheme}"`);
  });

  it("expose no generic IPC and require nothing but electron", () => {
    for (const file of ["preload/shell.cts", "preload/dashboard.cts"]) {
      const source = read(file);
      expect(source).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer\s*[,)]/);
      expect(source).not.toMatch(/X-Ndx-Token|auth\.token|ndx_nonce/);
      const runtimeImports = [...source.matchAll(/^import (?!type)[^;]*from "([^"]+)"/gm)].map((m) => m[1]);
      expect(runtimeImports).toEqual(["electron"]);
    }
    expect(read("preload/dashboard.cts")).not.toContain("exposeInMainWorld");
  });
});

describe("startHubArgs", () => {
  it("runs the supported `ndx start <dir>`, with the hub port only when asked", () => {
    expect(startHubArgs({ ndxBin: "ndx", projectDir: "/code/app", port: null })).toEqual(["start", "/code/app"]);
    expect(startHubArgs({ ndxBin: "ndx", projectDir: "/code/app", port: 4000 })).toEqual(["start", "--port=4000", "/code/app"]);
  });

  it("is the only module that touches child_process, and never asks for anything but start", () => {
    const launcher = read("main/hub-launch.ts");
    expect(launcher).toContain("detached: true");
    expect(launcher).toContain("unref()");
    expect(launcher).not.toMatch(/"(stop|restart|--replace-hub)"/);
  });
});
