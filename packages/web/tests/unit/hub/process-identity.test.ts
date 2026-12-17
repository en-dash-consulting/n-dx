import { describe, expect, it } from "vitest";
import { parseLsofIdentity, parseProcStartTime } from "../../../src/hub/process-identity.js";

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
  it("keeps group, command and file names, dropping the pid and descriptor lines", () => {
    const out = ["p123", "g123", "cnode", "fcwd", "n/repo", "ftxt", "n/usr/local/bin/node", "ftxt", "n/usr/lib/dyld"].join("\n");
    expect(parseLsofIdentity(out)).toBe(["g123", "cnode", "n/repo", "n/usr/local/bin/node", "n/usr/lib/dyld"].join("\n"));
  });

  it("differs when only the working directory differs", () => {
    const at = (cwd: string) => parseLsofIdentity(["p1", "g1", "cnode", "fcwd", `n${cwd}`].join("\n"));
    expect(at("/a")).not.toBe(at("/b"));
  });

  it("reads none from output that names no command", () => {
    expect(parseLsofIdentity("")).toBeNull();
    expect(parseLsofIdentity("p123\n")).toBeNull();
  });
});
