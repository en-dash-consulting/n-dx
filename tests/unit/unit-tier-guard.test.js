/**
 * The unit-tier guard (tests/unit-tier-guard.mjs), exercised from inside the
 * tier it guards: this file is under tests/unit/ and on no register row, so
 * every attempt below is a violation. Each test drains the violations it
 * caused, or the guard's afterEach would fail it.
 */
import { exec, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  allowedReasons,
  isPromiseSettler,
  isUnitTierFile,
  parseRegister,
  ranCompletely,
  spawnReason,
  staleReasons,
  takeUnitTierViolations,
} from "../unit-tier-guard.mjs";

const RULE = /Unit-tier rule: a test in tests\/unit\/ must not .*Move the test to tests\/integration\//s;

/** The reasons of the violations queued so far, drained. */
const drained = () => takeUnitTierViolations().map((e) => /\((\S+):/.exec(e.message)?.[1]);

afterEach(() => {
  // A test that forgot to drain would fail in the guard's own afterEach;
  // draining here keeps one test's leftovers from reaching the next.
  takeUnitTierViolations();
});

describe("unit-tier guard: refused calls", () => {
  it("refuses a process spawn before it starts, naming the rule", () => {
    expect(() => spawnSync(process.execPath, ["-e", ""])).toThrow(RULE);
    expect(drained()).toEqual(["spawns-process"]);
  });

  it("names a git spawn separately, through exec and its promisified form", async () => {
    expect(() => exec("git --version")).toThrow(/spawns-git/);
    expect(() => promisify(exec)("git --version")).toThrow(/spawns-git/);
    await expect((async () => promisify(exec)('"git" status'))()).rejects.toThrow(/spawns-git/);
    expect(drained()).toEqual(["spawns-git", "spawns-git", "spawns-git"]);
  });

  it("refuses a socket listen", () => {
    expect(() => createServer().listen(0)).toThrow(RULE);
    expect(drained()).toEqual(["listens"]);
  });

  it("refuses a connection or a fetch to a host that is not loopback", async () => {
    expect(() => connect(80, "example.invalid")).toThrow(/network: connect to example\.invalid/);
    await expect(fetch("https://example.invalid/x")).rejects.toThrow(/network: fetch https:\/\/example\.invalid\/x/);
    expect(drained()).toEqual(["network", "network"]);
  });

  it("queues an awaited sleep above 0 ms without throwing, and lets a yield through", async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve));
    clearTimeout(setTimeout(() => {}, 5));
    expect(drained()).toEqual([]);

    await new Promise((resolve) => setTimeout(resolve, 1));
    await sleep(1);
    await promisify(setTimeout)(1);
    const errors = takeUnitTierViolations();
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(/must not wait on a real sleep \(sleeps: 1 ms\)/),
      expect.stringMatching(/sleeps: 1 ms/),
      expect.stringMatching(/sleeps: 1 ms/),
    ]);
  });
});

describe("unit-tier guard: allowed work", () => {
  it("reads and writes under a temp directory the test created", () => {
    const dir = mkdtempSync(join(tmpdir(), "unit-tier-guard-"));
    try {
      writeFileSync(join(dir, "note.txt"), "ok");
      expect(readFileSync(join(dir, "note.txt"), "utf-8")).toBe("ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(drained()).toEqual([]);
  });
});

describe("unit-tier guard: decisions", () => {
  it("knows a unit-tier path", () => {
    expect(isUnitTierFile("tests/unit/a.test.js")).toBe(true);
    expect(isUnitTierFile("packages/rex/tests/unit/x/b.test.ts")).toBe(true);
    expect(isUnitTierFile("packages/rex/tests/integration/b.test.ts")).toBe(false);
    expect(isUnitTierFile("tests/e2e/unit/c.test.js")).toBe(false);
  });

  it("tells git from other programs on every system's spelling", () => {
    expect(spawnReason("git")).toBe("spawns-git");
    expect(spawnReason("git status --short", { shell: true })).toBe("spawns-git");
    expect(spawnReason("C:\\Program Files\\Git\\cmd\\git.exe")).toBe("spawns-git");
    expect(spawnReason('"C:\\Program Files\\Git\\cmd\\git.EXE" status', { shell: true })).toBe("spawns-git");
    expect(spawnReason("git status --short")).toBe("spawns-process");
    expect(spawnReason("/usr/bin/git")).toBe("spawns-git");
    expect(spawnReason(process.execPath)).toBe("spawns-process");
    expect(spawnReason("gitleaks")).toBe("spawns-process");
  });

  it("recognises only a promise's own settle functions as an awaited timer", () => {
    let settlers = [];
    new Promise((resolve, reject) => (settlers = [resolve, reject]));
    expect(settlers.map(isPromiseSettler)).toEqual([true, true]);
    expect(isPromiseSettler(() => {})).toBe(false);
    expect(isPromiseSettler(function named() {})).toBe(false);
    expect(isPromiseSettler(console.log)).toBe(false);
    expect(isPromiseSettler(isPromiseSettler.bind(null))).toBe(false);
  });

  it("allows a register row only on the systems it names", () => {
    const rows = parseRegister(
      [
        "| File | Reason | Systems | Note |",
        "|---|---|---|---|",
        "| `tests/unit/a.test.js` | spawns-git | all | to move to integration |",
        "| `tests/unit/a.test.js` | sleeps | linux, darwin |  |",
      ].join("\n"),
    );
    expect(rows.map((r) => [r.reason, r.systems])).toEqual([
      ["spawns-git", ["linux", "darwin", "win32"]],
      ["sleeps", ["linux", "darwin"]],
    ]);
    expect([...allowedReasons(rows, "tests/unit/a.test.js", "darwin")].sort()).toEqual(["sleeps", "spawns-git"]);
    expect([...allowedReasons(rows, "tests/unit/a.test.js", "win32")]).toEqual(["spawns-git"]);
    expect([...allowedReasons(rows, "tests/unit/b.test.js", "linux")]).toEqual([]);
  });

  it("calls a row stale only after a complete, passing run that never did what it says", () => {
    const test = (mode, state) => ({ type: "test", mode, result: state ? { state } : undefined });
    expect(ranCompletely({ tasks: [test("run", "pass"), { type: "suite", tasks: [test("run", "pass")] }] })).toBe(true);
    expect(ranCompletely({ tasks: [test("run", "pass"), test("skip")] })).toBe(false);
    expect(ranCompletely({ tasks: [{ type: "suite", tasks: [test("run", "fail")] }] })).toBe(false);
    expect(staleReasons(new Set(["sleeps", "spawns-git"]), new Set(["spawns-git"]))).toEqual(["sleeps"]);
    expect(staleReasons(new Set(["sleeps"]), new Set(["sleeps", "listens"]))).toEqual([]);
  });
});
