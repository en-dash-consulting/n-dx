import { describe, expect, it } from "vitest";
import { darwinIdentity, parseLsofIdentity, parseProcStartTime } from "../../../src/hub/process-identity.js";

describe("parseProcStartTime", () => {
  // Fields 3..22 after `comm`: state ppid pgrp session tty tpgid flags minflt cminflt majflt
  // cmajflt utime stime cutime cstime priority nice threads itrealvalue starttime.
  const tail = "S 1 42 42 0 -1 4194560 100 0 0 0 5 3 0 0 20 0 11 0 987654 1234567 89";

  it("reads field 22", () => {
    expect(parseProcStartTime(`42 (node) ${tail}`)).toBe("987654");
  });

  it("counts from the last parenthesis when comm holds spaces and parentheses", () => {
    expect(parseProcStartTime(`42 (a ) (b) ${tail}`)).toBe("987654");
  });

  it("reads none from a truncated or malformed line", () => {
    expect(parseProcStartTime("42 (node) S 1 42")).toBeNull();
    expect(parseProcStartTime("not a stat line")).toBeNull();
  });
});

describe("parseLsofIdentity", () => {
  it("keeps group, command and working directory, dropping the pid and descriptor lines", () => {
    const out = ["p123", "g123", "cnode", "fcwd", "n/repo"].join("\n");
    expect(parseLsofIdentity(out)).toBe(["g123", "cnode", "n/repo"].join("\n"));
  });

  it("ignores mapped files, which change while a process runs", () => {
    const own = ["p123", "g123", "cnode", "fcwd", "n/repo"];
    const mapped = [...own, "ftxt", "n/usr/local/bin/node", "ftxt", "n/usr/share/icu/icudt78l.dat"];
    expect(parseLsofIdentity(mapped.join("\n"))).toBe(parseLsofIdentity(own.join("\n")));
  });

  it("differs when only the working directory differs", () => {
    const at = (cwd: string) => parseLsofIdentity(["p1", "g1", "cnode", "fcwd", `n${cwd}`].join("\n"));
    expect(at("/a")).not.toBe(at("/b"));
  });

  it("reads none from output that names no command", () => {
    expect(parseLsofIdentity("")).toBeNull();
    expect(parseLsofIdentity("p123\n")).toBeNull();
  });

  it("reads none from output that names no working directory", () => {
    expect(parseLsofIdentity("p123\ng123\ncnode\n")).toBeNull();
    expect(parseLsofIdentity("p123\ng123\ncnode\nfcwd\nncwd|rtd info error: Operation not permitted\n")).toBeNull();
  });
});

describe("darwinIdentity", () => {
  // Two Node children of one process group, started in one directory: lsof sees them alike.
  const lsof = (pid: number) => [`p${pid}`, "g100", "cnode", "fcwd", "n/repo"].join("\n");

  it("tells apart processes lsof sees alike by their start time", () => {
    const first = darwinIdentity("Thu Dec 17 05:00:01 2026", lsof(201));
    const reused = darwinIdentity("Thu Dec 17 05:07:42 2026", lsof(201));
    expect(first).not.toBeNull();
    expect(reused).not.toBeNull();
    expect(reused).not.toBe(first);
    expect(darwinIdentity("Thu Dec 17 05:00:01 2026", lsof(201))).toBe(first);
  });

  it("reads none when the start time cannot be read", () => {
    expect(darwinIdentity(null, lsof(201))).toBeNull();
    expect(darwinIdentity("", lsof(201))).toBeNull();
  });

  it("reads none when lsof names no command", () => {
    expect(darwinIdentity("Thu Dec 17 05:00:01 2026", null)).toBeNull();
    expect(darwinIdentity("Thu Dec 17 05:00:01 2026", "p201\n")).toBeNull();
  });
});
