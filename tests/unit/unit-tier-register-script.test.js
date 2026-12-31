/**
 * scripts/unit-tier-register.mjs: the systems a recorded spawns-process row
 * applies to, when a recording proves a row stale, and what `--write` keeps.
 */
import { describe, expect, it } from "vitest";
import { compare, leakLine, reportExitCode, rewriteRows, summarise, systemsFor } from "../../scripts/unit-tier-register.mjs";

describe("unit-tier register recorder", () => {
  it("names the systems a host probe runs on", () => {
    expect(systemsFor(["sandbox-exec", "which"])).toEqual(["linux", "darwin"]);
    expect(systemsFor(["ioreg", "which"])).toEqual(["linux", "darwin", "win32"]);
    expect(systemsFor(["vm_stat"])).toEqual(["darwin"]);
    expect(systemsFor(["node"])).toEqual(["linux", "darwin", "win32"]);
  });

  it("calls a sleeps row stale only when the run never waited and the file's own code writes no wait", () => {
    // run-log.test.ts writes a 10 ms wait that only runs on a slow machine.
    const slowRun = "packages/hench/tests/unit/store/run-log.test.ts";
    const recording = [{ file: slowRun, complete: true, platform: "darwin" }].map((r) => JSON.stringify(r)).join("\n");
    const row = { file: slowRun, reason: "sleeps", systems: ["darwin"], note: "", line: 1 };
    expect(compare(summarise(recording), [row], "darwin").stale).toEqual([]);

    const plain = "tests/unit/unit-tier-register-script.test.js";
    const quiet = JSON.stringify({ file: plain, complete: true, platform: "darwin" });
    const plainRow = { ...row, file: plain };
    expect(compare(summarise(quiet), [plainRow], "darwin").stale).toEqual([plainRow]);
  });

  it("charges work another file left running to neither file, and an attempt with no owner to the running file", () => {
    // A real file, so --write keeps its row instead of dropping it as gone.
    const leaker = "tests/unit/unit-tier-guard.test.js";
    const running = "packages/x/tests/unit/running.test.ts";
    const recording = [
      { file: running, owner: leaker, reason: "spawns-process", detail: "spawnSync(ps -A)", platform: "linux" },
      { file: running, owner: leaker, reason: "spawns-process", detail: "spawnSync(ps -A)", platform: "linux" },
      { file: running, owner: leaker, reason: "sleeps", detail: "5 ms", delay: 5, platform: "linux" },
      { file: running, owner: null, reason: "listens", detail: "listen(0)", platform: "linux" },
      { file: running, owner: running, reason: "network", detail: "fetch(example.com)", platform: "linux" },
      { file: running, complete: true, platform: "linux" },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n");
    const summary = summarise(recording);
    const { files, delays, leaks } = summary;
    expect(files.has(leaker)).toBe(false);
    expect([...files.get(running).reasons].sort()).toEqual(["listens", "network"]);
    expect([...files.get(running).programs]).toEqual([]);
    expect(files.get(running).complete).toBe(true);
    expect(delays.size).toBe(0);
    expect(leaks).toEqual([
      { owner: leaker, file: running, reason: "spawns-process", detail: "spawnSync(ps -A)", count: 2 },
      { owner: leaker, file: running, reason: "sleeps", detail: "5 ms", count: 1 },
    ]);
    expect(leakLine(leaks[1])).toBe(`LEAK  sleeps  ${leaker} left it running; it ran during ${running}: 5 ms`);

    const row = { file: running, reason: "spawns-process", systems: ["linux"], note: "", line: 1 };
    expect(compare(summary, [row], "linux").stale).toEqual([row]);

    // With no rows, and with a row of the leaker's for another system: the
    // leak adds no row and widens none; only the running file's own calls do.
    const leakerRow = { file: leaker, reason: "spawns-process", systems: ["darwin"], note: "", line: 1 };
    for (const rows of [[], [leakerRow]]) {
      const diff = compare(summary, rows, "linux");
      expect(diff.unregistered).toEqual([
        { file: running, reason: "listens" },
        { file: running, reason: "network" },
      ]);
      const written = rewriteRows(rows, diff, summary, "linux");
      expect(written.filter((r) => r.file === leaker)).toEqual(rows);
      expect(written.filter((r) => r.file === running).map((r) => r.reason)).toEqual(["listens", "network"]);
    }
  });

  it("fails the report on any leak, also with --write, and on a difference only without --write", () => {
    expect(reportExitCode({ differs: 0, leaks: 1, write: true })).toBe(1);
    expect(reportExitCode({ differs: 0, leaks: 1, write: false })).toBe(1);
    expect(reportExitCode({ differs: 2, leaks: 0, write: false })).toBe(1);
    expect(reportExitCode({ differs: 2, leaks: 0, write: true })).toBe(0);
    expect(reportExitCode({ differs: 0, leaks: 0, write: false })).toBe(0);
  });

  describe("--write", () => {
    const plain = "tests/unit/unit-tier-register-script.test.js";
    const quiet = summarise(JSON.stringify({ file: plain, complete: true, platform: "darwin" }));
    const write = (rows) => rewriteRows(rows, compare(quiet, rows, "darwin"), quiet, "darwin");

    it("takes only the recorded system off a stale row", () => {
      const row = { file: plain, reason: "spawns-process", systems: ["linux", "darwin", "win32"], note: "", line: 1 };
      expect(write([row])).toEqual([{ ...row, systems: ["linux", "win32"] }]);
    });

    it("drops a stale row once no system is left", () => {
      const row = { file: plain, reason: "spawns-process", systems: ["darwin"], note: "", line: 1 };
      expect(write([row])).toEqual([]);
    });

    it("drops a row whose file is gone, whatever its systems", () => {
      const row = { file: "tests/unit/no-such-file.test.js", reason: "listens", systems: ["linux", "darwin", "win32"], note: "", line: 1 };
      expect(write([row])).toEqual([]);
    });
  });
});
