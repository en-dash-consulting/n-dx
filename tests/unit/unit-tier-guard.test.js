/**
 * The unit-tier guard (tests/unit-tier-guard.mjs), exercised from inside the
 * tier it guards: this file is under tests/unit/ and on no register row, so
 * every attempt below is a violation. Each test drains the violations it
 * caused, or the guard's afterEach would fail it.
 */
import { exec, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  allowedReasons,
  isPromiseSettler,
  isUnitTierFile,
  judgeTimers,
  parseRegister,
  ranCompletely,
  readRegister,
  spawnCallReason,
  spawnReason,
  staleReasons,
  takeUnitTierViolations,
} from "../unit-tier-guard.mjs";
import { findPromiseWaits } from "../unit-tier-wait-scan.mjs";
import { buildWindowsCliCommandLine } from "../../packages/core/win-spawn.js";

const RULE = /Unit-tier rule: a test in tests\/unit\/ must not .*Move the test to tests\/integration\//s;

/** The reasons of the violations queued so far, drained. */
const drained = () => takeUnitTierViolations().map((e) => /\((\S+):/.exec(e.message)?.[1]);

afterEach(() => {
  // A test that forgot to drain would fail in the guard's own afterEach, which
  // runs after this one; judging and draining here keeps one test's leftovers
  // from reaching it.
  judgeTimers("test");
  takeUnitTierViolations();
});

describe("unit-tier guard: refused calls", () => {
  it("refuses a process spawn before it starts, naming the rule", () => {
    expect(() => spawnSync(process.execPath, ["-e", ""])).toThrow(RULE);
    expect(drained()).toEqual(["spawns-process"]);
  });

  it("refuses a synchronous spawn through the real module, once per call", () => {
    const real = createRequire(import.meta.url)("node:child_process");
    expect(() => real.spawnSync(process.execPath, ["-e", ""])).toThrow(RULE);
    expect(() => real.execFileSync(process.execPath, ["-e", ""])).toThrow(RULE);
    expect(() => real.execSync("git --version")).toThrow(/spawns-git: execSync\(git --version\)/);
    expect(drained()).toEqual(["spawns-process", "spawns-process", "spawns-git"]);
  });

  it("refuses a synchronous spawn from a CommonJS module, once per call", () => {
    const helper = createRequire(import.meta.url)("../fixtures/unit-tier-guard/cjs-spawn.cjs");
    expect(() => helper.spawnSyncNode()).toThrow(/spawns-process: spawnSync\(/);
    expect(() => helper.execFileSyncNode()).toThrow(/spawns-process: execFileSync\(/);
    expect(drained()).toEqual(["spawns-process", "spawns-process"]);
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

  it("refuses a listen whose options JSON cannot hold, naming them", () => {
    const options = { port: 0, big: 1n };
    options.self = options;
    expect(() => createServer().listen(options)).toThrow(/listen\(<ref \*1> \{ port: 0, big: 1n, self: \[Circular \*1\] \}\)/);
    expect(drained()).toEqual(["listens"]);
  });

  it("refuses a connection or a fetch to a host that is not loopback", async () => {
    expect(() => connect(80, "example.invalid")).toThrow(/network: connect to example\.invalid/);
    await expect(fetch("https://example.invalid/x")).rejects.toThrow(/network: fetch https:\/\/example\.invalid\/x/);
    expect(drained()).toEqual(["network", "network"]);
  });

  it("refuses a node:http request to a host that is not loopback before DNS", () => {
    // http's agent hands net `path: null`, which is not an IPC path.
    const lookup = vi.fn();
    expect(() => httpRequest("http://example.invalid:8123/", { lookup }).end()).toThrow(
      /network: connect to example\.invalid/,
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(drained()).toEqual(["network"]);
  });
});

/**
 * Sleeps are judged at the end of the test; `judged()` judges now, as the
 * guard's afterEach would, and drains what that queued.
 */
const judged = () => {
  judgeTimers("test");
  return takeUnitTierViolations().map((e) => e.message);
};

describe("unit-tier guard: a sleep is a promise-settling timer never cancelled", () => {
  it("lets a yield through: no delay, or 0 ms", async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve));
    await sleep(0);
    expect(judged()).toEqual([]);
  });

  it("calls an awaited timer that nobody cancelled a sleep, without throwing", async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(judged()).toEqual([expect.stringMatching(/must not wait on a real sleep \(sleeps: 1 ms, never cancelled\).*cancel a time limit/s)]);
  });

  it("calls an uncancelled timer a sleep whether or not it has fired", () => {
    let handle;
    void new Promise((resolve) => {
      handle = setTimeout(resolve, 60_000);
    });
    expect(judged()).toEqual([expect.stringMatching(/sleeps: 60000 ms, never cancelled/)]);
    clearTimeout(handle);
  });

  it("calls a timer kept in a variable and never cancelled a sleep, as the code check does", async () => {
    let handle;
    await new Promise((resolve) => {
      handle = setTimeout(resolve, 1);
    });
    expect(handle).toBeDefined();
    expect(judged()).toEqual([expect.stringMatching(/sleeps: 1 ms/)]);
    expect(findPromiseWaits("await new Promise((resolve) => { handle = setTimeout(resolve, 1); });")).toEqual([
      { line: 1, delay: "1" },
    ]);
  });

  it("leaves a kept, uncancelled, wrapped resolve to the code check, which reports it", async () => {
    await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(1), 5);
      expect(timer).toBeDefined();
    });
    expect(judged()).toEqual([]);
    expect(findPromiseWaits("await new Promise(resolve => { const timer = setTimeout(() => resolve(1), 5) })")).toEqual([
      { line: 1, delay: "5" },
    ]);
  });

  it("does not call a cancelled time limit a sleep, nor does the code check", () => {
    let limit;
    void new Promise((_, reject) => {
      limit = setTimeout(reject, 50);
    });
    clearTimeout(limit);
    expect(judged()).toEqual([]);
    expect(
      findPromiseWaits("void new Promise((_, reject) => { limit = setTimeout(reject, 50); });\nclearTimeout(limit);"),
    ).toEqual([]);
    expect(
      findPromiseWaits("new Promise((r) => { this.limit = setTimeout(() => r(1), 50); });\nclearTimeout(Number(this.limit));"),
    ).toEqual([]);
  });

  it("does not call a limit cancelled after it ran out a sleep", async () => {
    let limit;
    const ranOut = new Promise((_, reject) => {
      limit = setTimeout(reject, 1);
    });
    await expect(ranOut).rejects.toBeUndefined();
    clearTimeout(limit);
    expect(judged()).toEqual([]);
  });

  it("accepts a timer cleared by its numeric id", () => {
    let handle;
    void new Promise((resolve) => {
      handle = setTimeout(resolve, 50);
    });
    clearTimeout(Number(handle));
    expect(judged()).toEqual([]);
  });

  it("calls a timers/promises wait a sleep unless its signal was aborted", async () => {
    await sleep(1);
    await promisify(setTimeout)(1);
    expect(judged()).toEqual([expect.stringMatching(/sleeps: 1 ms/), expect.stringMatching(/sleeps: 1 ms/)]);

    const controller = new AbortController();
    const aborted = sleep(50, undefined, { signal: controller.signal });
    controller.abort();
    await expect(aborted).rejects.toThrow(/abort/i);
    expect(judged()).toEqual([]);
  });

  it("leaves a wrapped resolve to the code check, which reads it from the source", async () => {
    await new Promise((resolve) => setTimeout(() => resolve("value"), 1));
    expect(judged()).toEqual([]);
    expect(findPromiseWaits("await new Promise((resolve) => setTimeout(() => resolve(value), ms));")).toEqual([
      { line: 1, delay: "ms" },
    ]);
  });

  it("does not call a fake timer a sleep", async () => {
    vi.useFakeTimers();
    try {
      const waited = new Promise((resolve) => setTimeout(resolve, 1_000));
      vi.advanceTimersByTime(1_000);
      await waited;
    } finally {
      vi.useRealTimers();
    }
    expect(judged()).toEqual([]);
  });
});

describe("unit-tier guard: the code check", () => {
  it("finds a direct or wrapped settle above 0 ms inside new Promise", () => {
    const source = [
      "await new Promise((resolve) => setTimeout(resolve, 10));",
      "await new Promise<void>((r) => setTimeout(r, 1_000));",
      "await new Promise(function (res) { setTimeout(() => { res(); }, DELAY); });",
      "await new Promise((_, reject) => setTimeout(() => reject(new Error('x')), 3000));",
    ].join("\n");
    expect(findPromiseWaits(source)).toEqual([
      { line: 1, delay: "10" },
      { line: 2, delay: "1_000" },
      { line: 3, delay: "DELAY" },
      { line: 4, delay: "3000" },
    ]);
  });

  it("reports a kept handle that nothing cancels, or that only a different name cancels", () => {
    const source = [
      "await new Promise((resolve) => { const t = setTimeout(resolve, 50); });",
      "await new Promise((resolve) => { const timer = setTimeout(resolve, 50); });",
      "clearTimeout(timerB); clearTimeout(timer.other);",
    ].join("\n");
    expect(findPromiseWaits(source)).toEqual([
      { line: 1, delay: "50" },
      { line: 2, delay: "50" },
    ]);
  });

  it("skips a yield, a cancelled kept handle, a timer that settles nothing, and one outside a promise", () => {
    const source = [
      "await new Promise((resolve) => setTimeout(resolve, 0));",
      "await new Promise((resolve) => setTimeout(resolve));",
      "await new Promise((resolve) => { const t = setTimeout(resolve, 50); t.unref(); clearTimeout(t); });",
      "await new Promise((resolve) => { setTimeout(() => console.log('tick'), 50); resolve(); });",
      "setTimeout(done, 50);",
    ].join("\n");
    expect(findPromiseWaits(source)).toEqual([]);
  });

  // Each sample below is a wait (line 2) placed in something that is not code,
  // followed by a real wait the reading must still find on line 3.
  const WAIT = "new Promise((resolve) => setTimeout(resolve, 5))";
  const REAL = "await new Promise((resolve) => setTimeout(resolve, 7));";
  const lines = (middle) => ["const a = 1;", middle, REAL].join("\n");
  const realOnly = [{ line: 3, delay: "7" }];

  it("ignores a wait inside a single-quoted string", () => {
    expect(findPromiseWaits(lines(`const s = '${WAIT}';`))).toEqual(realOnly);
  });

  it("ignores a wait inside a double-quoted string", () => {
    expect(findPromiseWaits(lines(`const s = "${WAIT}";`))).toEqual(realOnly);
  });

  it("ignores a wait in template text, across lines", () => {
    const source = ["const s = `", WAIT, "`;", REAL].join("\n");
    expect(findPromiseWaits(source)).toEqual([{ line: 4, delay: "7" }]);
  });

  it("reads code inside a template's ${...}, nested templates included", () => {
    const source = [
      "const s = `before ${await " + WAIT + "} after`;",
      "const t = `a ${`b ${await " + WAIT.replace("5", "6") + "} c`} d`;",
    ].join("\n");
    expect(findPromiseWaits(source)).toEqual([
      { line: 1, delay: "5" },
      { line: 2, delay: "6" },
    ]);
  });

  it("ignores a wait in a line comment", () => {
    expect(findPromiseWaits(lines(`// await ${WAIT};`))).toEqual(realOnly);
  });

  it("ignores a wait in a block comment, across lines", () => {
    const source = ["/* first", `await ${WAIT};`, "*/", REAL].join("\n");
    expect(findPromiseWaits(source)).toEqual([{ line: 4, delay: "7" }]);
  });

  it("is not thrown off by a regular expression that contains a quote or a comment marker", () => {
    const source = [
      String.raw`const q = /['"]\//g; const c = /\/\/ not a comment/; const d = 4 / 2;`,
      `const s = "${WAIT}";`,
      REAL,
    ].join("\n");
    expect(findPromiseWaits(source)).toEqual(realOnly);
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

  it("judges a cmd.exe /c spawn by the program its command line starts", () => {
    // execFileSyncCli's win32 shape: cmd.exe /d /v:off /s /c "<line>", with the
    // binary bare or resolved to a quoted absolute path. Built here, not spawned.
    const shape = (binary, args) => ["/d", "/v:off", "/s", "/c", `"${buildWindowsCliCommandLine(binary, args)}"`];
    const gitArgs = ["remote", "get-url", "origin"];
    const gitExe = "C:\\Program Files\\Git\\cmd\\git.exe";
    expect(spawnCallReason("cmd.exe", ["/d", "/s", "/c", "git remote get-url origin"])).toBe("spawns-git");
    expect(spawnCallReason("cmd.exe", shape("git", gitArgs))).toBe("spawns-git");
    expect(spawnCallReason("C:\\Windows\\System32\\CMD.EXE", shape(gitExe, gitArgs))).toBe("spawns-git");
    expect(spawnCallReason("cmd", ["/D", "/S", "/C", '"git" status'])).toBe("spawns-git");
    expect(spawnCallReason("cmd.exe", shape("where", ["sh"]))).toBe("spawns-process");
    expect(spawnCallReason("cmd.exe", ["/d", "/s", "/c", "icacls file /inheritance:r"])).toBe("spawns-process");
    expect(spawnCallReason("cmd.exe", ["/d"])).toBe("spawns-process");
    expect(spawnCallReason("git", ["status"])).toBe("spawns-git");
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

  it("reads the register strictly: missing or malformed is an error, never an empty list", () => {
    const dir = mkdtempSync(join(tmpdir(), "unit-tier-register-"));
    try {
      const path = join(dir, "register.md");
      expect(() => readRegister(path)).toThrow(/ENOENT/);
      writeFileSync(path, "# Register\n\nNo table here.\n");
      expect(() => readRegister(path)).toThrow(/no "\| File \| Reason \| Systems \| Note \|" table/);
      const table = "| File | Reason | Systems | Note |\n|---|---|---|---|\n";
      writeFileSync(path, `${table}| \`tests/unit/a.test.js\` | sleeps | all |  |\n| tests/unit/b.test.js | sleeps | all |\n`);
      expect(() => readRegister(path)).toThrow(/:4: not a register row/);
      writeFileSync(path, `${table}| \`tests/unit/a.test.js\` | sleeps | all |  |\n`);
      expect(readRegister(path).map((r) => r.file)).toEqual(["tests/unit/a.test.js"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
