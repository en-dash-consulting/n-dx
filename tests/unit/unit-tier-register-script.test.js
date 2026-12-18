/**
 * scripts/unit-tier-register.mjs: the systems a recorded spawns-process row
 * applies to, when a recording proves a row stale, and what `--write` keeps.
 */
import { describe, expect, it } from "vitest";
import { compare, rewriteRows, summarise, systemsFor } from "../../scripts/unit-tier-register.mjs";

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
