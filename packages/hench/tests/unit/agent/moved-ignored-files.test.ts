import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileIdentity, recordIgnoredFiles } from "../../../src/agent/analysis/moved-ignored-files.js";

/** Which recorded file a new path holds, by identity and by contents. */
describe("recordIgnoredFiles", () => {
  const BYTES = "private\n";
  let root: string;
  const at = (path: string): string => join(root, path);
  const put = (path: string, text = BYTES): void => {
    mkdirSync(dirname(at(path)), { recursive: true });
    writeFileSync(at(path), text);
  };
  /** One `git ls-tree -r -z` line. */
  const treeLine = (path: string, text: string): string =>
    `100644 blob ${createHash("sha1").update(`blob ${text.length}\0${text}`).digest("hex")}\t${path}\0`;
  const record = (start: { listed?: string[]; tree?: string } = {}, identity?: typeof fileIdentity) =>
    recordIgnoredFiles({ root, ignored: ["server/.env"], listed: [], tree: "", ...start }, identity);
  /** As a file system that reports no birth time. */
  const noBirthTime: typeof fileIdentity = (entry) => fileIdentity({ dev: entry.dev, ino: entry.ino, birthtimeNs: 0n });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "hench-moved-ignored-"));
    put("server/.env");
    mkdirSync(at("api"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("knows a moved file whatever its name, also edited in place", () => {
    const originOf = record();
    renameSync(at("server/.env"), at("api/settings"));
    expect(originOf("api/settings")).toBe("server/.env");
    writeFileSync(at("api/settings"), "edited\n");
    expect(originOf("api/settings")).toBe("server/.env");
    expect(originOf("api/")).toBeUndefined();
    expect(originOf("api/none")).toBeUndefined();
  });

  it("without a birth time knows no moved file, and still a copy", () => {
    const originOf = record({}, noBirthTime);
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBe("server/.env");
    renameSync(at("server/.env"), at("moved"));
    expect(originOf("moved")).toBeUndefined();
  });

  it("does not take a reused inode for the file, by its birth time", () => {
    expect(fileIdentity({ dev: 1n, ino: 2n, birthtimeNs: 3n })).not.toBe(fileIdentity({ dev: 1n, ino: 2n, birthtimeNs: 4n }));
    expect(fileIdentity({ dev: 1n, ino: 0n, birthtimeNs: 3n })).toBeUndefined();
  });

  it("knows a copy by name and bytes, and no other file", () => {
    const originOf = record();
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBe("server/.env");
    put("other/.env", "PRIVATE\n");
    put("other/env");
    expect([originOf("other/.env"), originOf("other/env")]).toEqual([undefined, undefined]);
    unlinkSync(at("server/.env"));
    expect(originOf("api/.env")).toBeUndefined();
  });

  it("does not match empty files", () => {
    put("server/.env", "");
    const originOf = record();
    put("api/.env", "");
    expect(originOf("api/.env")).toBeUndefined();
  });

  it("does not call bytes the starting commit holds private, whatever their line endings", () => {
    put("server/.env", "a\r\nb\r\n");
    const originOf = record({ tree: treeLine("LICENSE", "a\nb\n") });
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBeUndefined();
  });

  it("leaves a path that was there before the run alone, also a hard link of the file", () => {
    linkSync(at("server/.env"), at("tracked"));
    linkSync(at("server/.env"), at("untracked"));
    linkSync(at("server/.env"), at("new"));
    const originOf = record({ listed: ["untracked"], tree: treeLine("tracked", "older\n") });
    expect(["tracked", "untracked", "new"].map(originOf)).toEqual([undefined, undefined, "server/.env"]);
  });

  // Creating a link needs a privilege on Windows.
  it.skipIf(process.platform === "win32")("follows no link", () => {
    const originOf = record();
    symlinkSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBeUndefined();
  });
});
