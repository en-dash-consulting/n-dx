/**
 * `ndx config` is n-dx's own writer of n-dx's config: a save through it after
 * a run ended moves the run-end record forward, so the next `ndx work` does
 * not refuse to start on it (c5a4d4c3). A change someone else made first is
 * not laundered by a later save. A save made while a run holds the config
 * waits for the run and lands after it (b3d2d62d). `ndx config accept` takes a
 * change as reviewed without starting a run (decision D2).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { DEFAULT_TIMEOUT, hermeticEnv } from "./e2e-helpers.js";

const CLI_PATH = join(import.meta.dirname, "../../packages/core/cli.js");
const LLM_CLIENT = pathToFileURL(join(import.meta.dirname, "../../packages/llm-client/dist/public.js")).href;
const PATHS = [".n-dx.json", ".n-dx.local.json", ".mcp.json"];

let dir;
let record;

function ndxConfig(...args) {
  return spawnSync(process.execPath, [CLI_PATH, "config", ...args, dir], {
    encoding: "utf-8",
    timeout: DEFAULT_TIMEOUT,
    env: hermeticEnv({ ...process.env, NO_COLOR: "1" }),
  });
}

beforeEach(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-config-own-write-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".hench", "config.json"), JSON.stringify({ schema: "hench/v1" }));
  writeFileSync(join(dir, ".n-dx.json"), "{}\n");
  record = await import(LLM_CLIENT);
  // What the last run left.
  record.recordProtectedConfig(dir, PATHS);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ndx config after a run ended", () => {
  it("is not flagged at the next run start", () => {
    const res = ndxConfig("web.port", "4123");
    expect(res.status, res.stderr).toBe(0);
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([]);
  }, DEFAULT_TIMEOUT);

  it("does not launder a change someone else made to the file first", () => {
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }));
    const res = ndxConfig("web.port", "4123");
    expect(res.status, res.stderr).toBe(0);
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([".n-dx.json"]);
  }, DEFAULT_TIMEOUT);
});

describe("ndx config credentials --import after a run ended", () => {
  it("moves the key out of .n-dx.local.json without the next run refusing on it", () => {
    const home = mkdtempSync(join(tmpdir(), "ndx-config-own-write-home-"));
    try {
      writeFileSync(join(dir, ".n-dx.local.json"), JSON.stringify({ llm: { claude: { api_key: "sk-ant-placeholder-0123456789" } } }));
      // The run-end record lives under ndx home, so this test reads and
      // writes it in the home the command is given.
      const ndxHome = join(home, "ndx-home");
      process.env.NDX_HOME = ndxHome;
      // What the last run left, with the key still in the local file.
      record.recordProtectedConfig(dir, PATHS);
      const env = { ...process.env, NO_COLOR: "1", NDX_HOME: ndxHome };
      delete env.N_DX_HOME;
      const res = spawnSync(process.execPath, [CLI_PATH, "config", "credentials", "--import", dir], {
        cwd: dir,
        encoding: "utf-8",
        input: "",
        timeout: DEFAULT_TIMEOUT,
        env: hermeticEnv(env),
      });
      expect(res.status, res.stderr).toBe(0);
      expect(readFileSync(join(dir, ".n-dx.local.json"), "utf-8")).not.toContain("sk-ant-placeholder");
      expect(record.protectedConfigChangedSinceRun(dir)).toEqual([]);
    } finally {
      delete process.env.NDX_HOME;
      rmSync(home, { recursive: true, force: true });
    }
  }, DEFAULT_TIMEOUT);
});

describe("ndx init while a run holds the config", () => {
  it("waits for the run before it writes any of n-dx's config", async () => {
    const release = record.holdConfigForRun(dir);
    const child = spawn(process.execPath, [CLI_PATH, "init", "--no-llm", "--no-git", "--no-commit", "--quiet", dir], {
      env: hermeticEnv({ ...process.env, NO_COLOR: "1" }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    const exited = new Promise((resolve) => child.on("exit", resolve));
    const waiting = new Promise((resolve) => {
      child.stderr.on("data", (d) => {
        stderr += d;
        if (stderr.includes("holds n-dx's config")) resolve(undefined);
      });
      child.on("exit", () => resolve(undefined));
    });
    try {
      await waiting;
      expect(stderr).toContain(`A run (pid ${process.pid}) holds n-dx's config`);
      // Nothing init writes has been written: it is still waiting.
      expect(readFileSync(join(dir, ".n-dx.json"), "utf-8")).toBe("{}\n");
      expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
    } finally {
      child.kill();
      await exited;
      release();
    }
  }, DEFAULT_TIMEOUT);
});

describe("ndx config while a run holds the config", () => {
  it("waits for the run to let go, then saves, unflagged", async () => {
    const release = record.holdConfigForRun(dir);
    const child = spawn(process.execPath, [CLI_PATH, "config", "web.port", "4123", dir], {
      env: hermeticEnv({ ...process.env, NO_COLOR: "1" }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    const exited = new Promise((resolve) => child.on("exit", resolve));
    // The notice is printed before the wait begins, so once it is out the save
    // has not happened, however loaded the machine is.
    const waiting = new Promise((resolve) => {
      child.stderr.on("data", (d) => {
        stderr += d;
        if (stderr.includes("holds n-dx's config")) resolve(undefined);
      });
      child.on("exit", () => resolve(undefined));
    });
    await waiting;
    expect(stderr).toContain(`A run (pid ${process.pid}) holds n-dx's config`);
    expect(JSON.parse(readFileSync(join(dir, ".n-dx.json"), "utf-8"))).toEqual({});

    // The run ends: its record is written, then its hold goes.
    record.recordProtectedConfig(dir, PATHS);
    release();
    expect(await exited).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, ".n-dx.json"), "utf-8")).web.port).toBe(4123);
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([]);
  }, DEFAULT_TIMEOUT);

  it("saves under the config write lock a starting run takes, never beside it", async () => {
    // A run taking its hold and snapshot holds the lock; here for 4 s, far
    // longer than a real one, so the save has time to try to land beside it.
    const child = spawn(process.execPath, [CLI_PATH, "config", "web.port", "4123", dir], {
      env: hermeticEnv({ ...process.env, NO_COLOR: "1" }),
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += d; });
    let locked = true;
    let exitedWhileLocked = false;
    const exited = new Promise((resolve) => child.on("exit", (code) => {
      if (locked) exitedWhileLocked = true;
      resolve(code);
    }));
    let during;
    await record.withConfigWriteLock(dir, () => new Promise((resolve) => setTimeout(() => {
      during = JSON.parse(readFileSync(join(dir, ".n-dx.json"), "utf-8"));
      locked = false;
      resolve(undefined);
    }, 4000)));

    expect(exitedWhileLocked, stderr).toBe(false);
    expect(during).toEqual({});
    expect(await exited, stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, ".n-dx.json"), "utf-8")).web.port).toBe(4123);
  }, DEFAULT_TIMEOUT);
});

describe("ndx config accept (decision D2)", () => {
  it("takes a change made between runs as reviewed without starting a run, so the next run does not refuse", () => {
    writeFileSync(join(dir, ".mcp.json"), "{}");
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
    const res = ndxConfig("accept");
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("Accepted n-dx's config as reviewed: .mcp.json");
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([]);
    // Accepted, not rewritten.
    expect(readFileSync(join(dir, ".mcp.json"), "utf-8")).toBe("{}");
  }, DEFAULT_TIMEOUT);

  it("is refused while a run holds the config, and the change stays flagged", () => {
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const release = record.holdConfigForRun(dir);
    try {
      const res = ndxConfig("accept");
      expect(res.status).not.toBe(0);
      expect(`${res.stdout}\n${res.stderr}`).toContain(`A run is in progress (pid ${process.pid}`);
    } finally {
      release();
    }
    expect(record.protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  }, DEFAULT_TIMEOUT);
});
