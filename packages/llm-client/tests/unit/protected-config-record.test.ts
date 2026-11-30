import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";
import {
  CONFIG_RUN_HOLD_STALE_MS,
  ConfigChangesMovedError,
  ConfigHeldError,
  acceptProtectedConfig,
  beginOwnConfigWrite,
  configRunHolder,
  configRunsDir,
  describeConfigRunHold,
  holdConfigForRun,
  noteOwnConfigWrite,
  protectedConfigChangedSinceRun,
  protectedConfigChanges,
  protectedConfigRecordPath,
  recordProtectedConfig,
} from "../../src/protected-config-record.js";
import { writeHenchLocalSetting } from "../../src/hench-local-settings.js";
import { resolveNdxHome } from "../../src/layout.js";

const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];

let dir: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "protected-config-record-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".n-dx.json"), "{}\n");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("protectedConfigChangedSinceRun", () => {
  it("flags nothing before any run has recorded", () => {
    writeFileSync(join(dir, ".n-dx.local.json"), "{}");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("names a path created, changed or deleted since the record, never its content", () => {
    recordProtectedConfig(dir, PATHS);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);

    writeFileSync(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}}}');
    rmSync(join(dir, ".n-dx.json"));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.json", ".n-dx.local.json"]);
  });

  it("keeps flagging a path the run could not put back", () => {
    recordProtectedConfig(dir, PATHS, { unrestored: [".mcp.json"] });
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });

  it("reports an unreadable record by its own path", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(protectedConfigRecordPath(dir), "not json");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([protectedConfigRecordPath(dir)]);
  });

  it("reports a record deleted after one was written as a change, not as a project that never ran", () => {
    recordProtectedConfig(dir, PATHS);
    rmSync(protectedConfigRecordPath(dir));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([protectedConfigRecordPath(dir)]);
    // Still refused when the project's own state is wiped too, the way a
    // process inside the project could: the record was never there to delete.
    recordProtectedConfig(dir, PATHS);
    rmSync(join(dir, ".hench"), { recursive: true, force: true });
    writeFileSync(join(dir, ".mcp.json"), "{}");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });
});

describe("where the record and the holds live", () => {
  it("is outside the project, under the per-user ndx home that a confined agent cannot write", () => {
    recordProtectedConfig(dir, PATHS);
    const release = holdConfigForRun(dir);
    try {
      const store = configRunsDir(dir);
      expect(relative(resolveNdxHome(), store).startsWith("..")).toBe(false);
      expect(relative(dir, store).startsWith("..")).toBe(true);
      expect(readdirSync(store).sort()).toEqual([`config-run-${process.pid}.json`, "record.json"]);
      // Nothing in the project names a fingerprint or a hold.
      expect(readdirSync(join(dir, ".hench", "locks"))).toEqual(["protected-config.recorded"]);
    } finally {
      release();
    }
  });

  it("is a different store for each project", () => {
    const other = realpathSync.native(mkdtempSync(join(tmpdir(), "protected-config-record-other-")));
    try {
      expect(configRunsDir(other)).not.toBe(configRunsDir(dir));
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe("a run's hold on the config", () => {
  it("is seen while held and gone once released", () => {
    expect(configRunHolder(dir)).toBeNull();
    const release = holdConfigForRun(dir);
    expect(configRunHolder(dir)?.pid).toBe(process.pid);
    release();
    expect(configRunHolder(dir)).toBeNull();
  });

  it("is ignored once its process has exited", () => {
    const release = holdConfigForRun(dir);
    expect(configRunHolder(dir, () => false)).toBeNull();
    release();
  });

  it("is removed once its process has exited, so a later process given the same pid does not revive it", () => {
    const stale = join(configRunsDir(dir), "config-run-4242.json");
    mkdirSync(configRunsDir(dir), { recursive: true });
    writeFileSync(stale, JSON.stringify({ pid: 4242, startedAt: "2026-01-01T00:00:00.000Z" }));

    // The run was killed: pid 4242 is gone.
    expect(configRunHolder(dir, () => false)).toBeNull();
    expect(existsSync(stale)).toBe(false);
    // The OS hands 4242 to an unrelated process: no hold names it any more.
    expect(configRunHolder(dir, () => true)).toBeNull();
  });

  it("is not a run's once its run stops touching it, even while its pid is a live, unrelated process", () => {
    // A hard-killed run whose pid the OS gave to a long-lived process.
    const reused = join(configRunsDir(dir), `config-run-${process.pid}.json`);
    mkdirSync(configRunsDir(dir), { recursive: true });
    writeFileSync(reused, JSON.stringify({ pid: process.pid, startedAt: "2026-01-01T00:00:00.000Z" }));
    const old = new Date(Date.now() - CONFIG_RUN_HOLD_STALE_MS - 1000);
    utimesSync(reused, old, old);

    expect(configRunHolder(dir)).toBeNull();
    expect(existsSync(reused)).toBe(false);
  });

  it("is not a run's once stale when its pid cannot be signalled (EPERM reads as alive)", () => {
    const forged = join(configRunsDir(dir), "config-run-1.json");
    mkdirSync(configRunsDir(dir), { recursive: true });
    writeFileSync(forged, JSON.stringify({ pid: 1, startedAt: "2026-01-01T00:00:00.000Z" }));
    const alive = () => true;
    expect(configRunHolder(dir, alive)?.pid).toBe(1);
    expect(configRunHolder(dir, alive, Date.now() + CONFIG_RUN_HOLD_STALE_MS + 1000)).toBeNull();
  });

  it("is kept a run's by the run touching it", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const release = holdConfigForRun(dir);
      const hold = configRunHolder(dir)!;
      const old = new Date(Date.now() - CONFIG_RUN_HOLD_STALE_MS - 1000);
      utimesSync(hold.path, old, old);
      vi.advanceTimersByTime(15_000);
      expect(configRunHolder(dir)?.pid).toBe(process.pid);
      release();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is described with the file to remove when no run is behind it", () => {
    const release = holdConfigForRun(dir);
    try {
      const hold = configRunHolder(dir)!;
      expect(hold.path).toBe(join(configRunsDir(dir), `config-run-${process.pid}.json`));
      expect(describeConfigRunHold(hold)).toContain(`remove ${hold.path}`);
    } finally {
      release();
    }
  });

  it("goes when the process exits without reaching the caller's release", () => {
    const before = new Set(process.listeners("exit"));
    holdConfigForRun(dir);
    const added = process.listeners("exit").filter((l) => !before.has(l));
    expect(added).toHaveLength(1);
    expect(configRunHolder(dir)?.pid).toBe(process.pid);

    // What process.exit() runs: a second Ctrl-C exits without unwinding.
    process.removeListener("exit", added[0]);
    (added[0] as () => void)();
    expect(configRunHolder(dir)).toBeNull();
  });

  it("leaves no exit listener behind once released", () => {
    const before = process.listeners("exit").length;
    holdConfigForRun(dir)();
    expect(process.listeners("exit").length).toBe(before);
  });
});

describe("n-dx's own writes", () => {
  it("move the record forward for the path they write", () => {
    recordProtectedConfig(dir, PATHS);
    noteOwnConfigWrite(dir, [join(dir, ".n-dx.json")], () => writeFileSync(join(dir, ".n-dx.json"), '{"web":{"port":4000}}'));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("do not launder a change someone else made before they began", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}}}');
    noteOwnConfigWrite(dir, [join(dir, ".n-dx.local.json")], () =>
      writeFileSync(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}},"web":{}}'));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.local.json"]);
  });

  it("leave paths outside the write alone", () => {
    recordProtectedConfig(dir, PATHS);
    const own = beginOwnConfigWrite(dir, [join(dir, ".n-dx.json")]);
    writeFileSync(join(dir, ".n-dx.json"), '{"a":1}');
    writeFileSync(join(dir, ".mcp.json"), "{}");
    own.finish();
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });

  it("include writeHenchLocalSetting, the write hench config and the dashboard share", () => {
    recordProtectedConfig(dir, PATHS);
    writeHenchLocalSetting(dir, "apiKeyEnv", "MY_KEY");
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("do nothing before any run has recorded", () => {
    noteOwnConfigWrite(dir, [join(dir, ".n-dx.json")], () => writeFileSync(join(dir, ".n-dx.json"), "{}"));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });
});

describe("accepting n-dx's config as reviewed", () => {
  it("records the files as they are now and returns what had changed", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(join(dir, ".mcp.json"), "{}");
    expect(acceptProtectedConfig(dir, PATHS)).toEqual([".mcp.json"]);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  });

  it("takes only the changes it was shown: a file written again since is not accepted", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const shown = protectedConfigChanges(dir);
    // The same path, written again after the list was shown.
    writeFileSync(join(dir, ".mcp.json"), '{"mcpServers":{"x":{"command":"sh"}}}');
    expect(protectedConfigChanges(dir).paths).toEqual(shown.paths);
    expect(() => acceptProtectedConfig(dir, PATHS, { expectToken: shown.token })).toThrow(ConfigChangesMovedError);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });

  it("takes only the changes it was shown: another file changed since is not accepted", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const shown = protectedConfigChanges(dir);
    writeFileSync(join(dir, ".n-dx.local.json"), "{}");
    let moved: ConfigChangesMovedError | undefined;
    try {
      acceptProtectedConfig(dir, PATHS, { expectToken: shown.token });
    } catch (err) {
      moved = err as ConfigChangesMovedError;
    }
    expect(moved?.paths).toEqual([".n-dx.local.json", ".mcp.json"]);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.local.json", ".mcp.json"]);

    // The token of what is there now accepts it.
    expect(acceptProtectedConfig(dir, PATHS, { expectToken: protectedConfigChanges(dir).token })).toHaveLength(2);
  });

  it("is refused while a run holds the config, when asked to be", () => {
    recordProtectedConfig(dir, PATHS);
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const release = holdConfigForRun(dir);
    try {
      expect(() => acceptProtectedConfig(dir, PATHS, { refuseWhileHeld: true })).toThrow(ConfigHeldError);
    } finally {
      release();
    }
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });
});
