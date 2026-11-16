import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isProcessRunning, runWeb } from "../../packages/core/web.js";
import { resolveLayout } from "../../packages/core/layout.js";

afterEach(() => vi.restoreAllMocks());

describe("stopping a server owned by another user", () => {
  it("reports failure and preserves the pid and port files after EPERM", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ndx-stop-permission-"));
    const paths = resolveLayout(dir);
    const pidText = JSON.stringify({ pid: 4240, port: 3117 });
    await writeFile(paths.webPidFile, pidText);
    await writeFile(paths.webPortFile, "3117");
    const kill = vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error("denied"), { code: "EPERM" }); });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(isProcessRunning(4240)).toBe(true);
      expect(await runWeb(dir, ["stop"], { exit: vi.fn(), run: vi.fn(), tools: {}, __dir: dir })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("permission denied"));
      expect(await readFile(paths.webPidFile, "utf-8")).toBe(pidText);
      expect(await readFile(paths.webPortFile, "utf-8")).toBe("3117");
      expect(kill.mock.calls.every(([, signal]) => signal === 0)).toBe(true);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it("still recognizes ESRCH as a dead process", () => {
    vi.spyOn(process, "kill").mockImplementation(() => { throw Object.assign(new Error("gone"), { code: "ESRCH" }); });
    expect(isProcessRunning(4240)).toBe(false);
  });
});
