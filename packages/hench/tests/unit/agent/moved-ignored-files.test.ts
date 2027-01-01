import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync,
  rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileIdentity, recordIgnoredFiles } from "../../../src/agent/analysis/moved-ignored-files.js";

/** Which recorded file a new path holds: by identity, by contents, and by which of two was written last. */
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
  const record = (start: Partial<Parameters<typeof recordIgnoredFiles>[0]> = {}, opts?: Parameters<typeof recordIgnoredFiles>[1]) =>
    recordIgnoredFiles({ root, ignored: ["server/.env"], listed: [], tree: "", ...start }, opts);
  /** Write `path` again as a new file with the same bytes, as `git stash pop` and `sed -i` do. */
  const rewrite = (path: string): void => {
    writeFileSync(at(`${path}.tmp`), readFileSync(at(path)));
    unlinkSync(at(path));
    renameSync(at(`${path}.tmp`), at(path));
  };
  /** Repeat `change` of `path` until the file system's clock puts it after `earlier`. */
  const after = (earlier: string, path: string, change: () => void): void => {
    const { ctimeNs } = lstatSync(at(earlier), { bigint: true });
    do change(); while (lstatSync(at(path), { bigint: true }).ctimeNs <= ctimeNs);
  };
  /** As a file system that reports no birth time. */
  const noBirthTime: typeof fileIdentity = (entry) => fileIdentity({ dev: entry.dev, ino: entry.ino, birthtimeNs: 0n });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "hench-moved-ignored-"));
    put("server/.env");
    mkdirSync(at("api"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("knows a moved file whatever its name, also edited in place", async () => {
    const originOf = await record();
    renameSync(at("server/.env"), at("api/settings"));
    expect(originOf("api/settings")).toBe("server/.env");
    writeFileSync(at("api/settings"), "edited\n");
    expect(originOf("api/settings")).toBe("server/.env");
    expect(originOf("api/")).toBeUndefined();
    expect(originOf("api/none")).toBeUndefined();
  });

  it("without a birth time knows a copy, and a moved file until it is edited", async () => {
    const originOf = await record({}, { identityOf: noBirthTime });
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBe("server/.env");
    renameSync(at("server/.env"), at("moved"));
    expect(originOf("moved")).toBe("server/.env");
    writeFileSync(at("moved"), "edited\n");
    expect(originOf("moved")).toBeUndefined();
  });

  it("knows a moved file that was written again, whatever its name, by the bytes it had at the start", async () => {
    const originOf = await record();
    renameSync(at("server/.env"), at("api/settings"));
    rewrite("api/settings");
    expect(originOf("api/settings")).toBe("server/.env");
    utimesSync(at("api/settings"), new Date(0), new Date(0));
    expect(originOf("api/settings")).toBe("server/.env");
    put("api/other", "PRIVATE\n");
    expect(originOf("api/other")).toBeUndefined();
  });

  it("reads no file over the bound, nor past the total, smallest first", async () => {
    put("server/big", "0123456789");
    put("server/huge", "01234567890123456789");
    const ignored = ["server/huge", "server/big", "server/.env"];
    const known = async (bounds: { perFile: number; total: number }) => {
      const originOf = await record({ ignored }, { bounds });
      return ignored.map((name) => {
        renameSync(at(name), at("api/moved"));
        rewrite("api/moved");
        const origin = originOf("api/moved");
        renameSync(at("api/moved"), at(name));
        return origin;
      });
    };
    expect(await known({ perFile: 10, total: 100 })).toEqual([undefined, "server/big", "server/.env"]);
    expect(await known({ perFile: 100, total: 17 })).toEqual([undefined, undefined, "server/.env"]);
  });

  it("knows a file whose folder was renamed in case only, and written again", async ({ skip }) => {
    skip(!existsSync(at("SERVER")), "this file system tells case apart");
    const originOf = await record();
    renameSync(at("server"), at("Server"));
    rewrite("Server/.env");
    expect(originOf("Server/.env")).toBe("server/.env");
  });

  it("does not take a reused inode for the file, by its birth time", () => {
    expect(fileIdentity({ dev: 1n, ino: 2n, birthtimeNs: 3n })).not.toBe(fileIdentity({ dev: 1n, ino: 2n, birthtimeNs: 4n }));
    expect(fileIdentity({ dev: 1n, ino: 0n, birthtimeNs: 3n })).toBeUndefined();
  });

  it("knows a copy by name and bytes, and no other file", async () => {
    const originOf = await record();
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBe("server/.env");
    put("other/.env", "PRIVATE\n");
    put("other/env");
    expect([originOf("other/.env"), originOf("other/env")]).toEqual([undefined, undefined]);
    unlinkSync(at("server/.env"));
    expect(originOf("api/.env")).toBe("server/.env");
  });

  it("keeps a copy private when only the original's mode changed after it", async () => {
    const originOf = await record();
    copyFileSync(at("server/.env"), at("api/.env"));
    let mode = 0o600;
    after("api/.env", "server/.env", () => chmodSync(at("server/.env"), mode ^= 0o200));
    chmodSync(at("server/.env"), 0o600);
    expect(originOf("api/.env")).toBe("server/.env");
  });

  it("knows the copy of a file the run edited first", async () => {
    const originOf = await record();
    put("server/.env", "edited\n");
    after("server/.env", "api/.env", () => put("api/.env", "edited\n"));
    expect(originOf("api/.env")).toBe("server/.env");
  });

  describe("a new page whose build fills an ignored folder", () => {
    const PAGE = "<p>new</p>\n";
    const recordBuild = () => record({ ignored: ["dist/index.html"] });

    it.each([["other contents", "<p>old</p>\n"], ["what an earlier attempt left", PAGE]])("is the run's own, over %s", async (_label, old) => {
      put("dist/index.html", old);
      const originOf = await recordBuild();
      put("public/index.html", PAGE);
      after("public/index.html", "dist/index.html", () => copyFileSync(at("public/index.html"), at("dist/index.html")));
      expect(originOf("public/index.html")).toBeUndefined();
    });

    it("is the run's own, as a hard link", async () => {
      put("dist/index.html", "<p>old</p>\n");
      const originOf = await recordBuild();
      put("public/index.html", PAGE);
      unlinkSync(at("dist/index.html"));
      linkSync(at("public/index.html"), at("dist/index.html"));
      expect(originOf("public/index.html")).toBeUndefined();
    });

    it("is taken for the private one when a leftover has its bytes and was not written again", async () => {
      put("dist/index.html", PAGE);
      const originOf = await recordBuild();
      put("public/index.html", PAGE);
      expect(originOf("public/index.html")).toBe("dist/index.html");
    });
  });

  it("does not match empty files", async () => {
    put("server/.env", "");
    const originOf = await record();
    put("api/.env", "");
    expect(originOf("api/.env")).toBeUndefined();
  });

  it("does not call bytes the starting commit holds private, whatever their line endings", async () => {
    put("server/.env", "a\r\nb\r\n");
    const originOf = await record({ tree: treeLine("LICENSE", "a\nb\n") });
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBeUndefined();
  });

  it("leaves a path that was there before the run alone, also a hard link of the file", async () => {
    linkSync(at("server/.env"), at("tracked"));
    linkSync(at("server/.env"), at("untracked"));
    linkSync(at("server/.env"), at("new"));
    const originOf = await record({ listed: ["untracked"], tree: treeLine("tracked", "older\n") });
    expect(["tracked", "untracked", "new"].map(originOf)).toEqual([undefined, undefined, "server/.env"]);
  });

  // Creating a link needs a privilege on Windows.
  it.skipIf(process.platform === "win32")("knows a copy of a file that is a link, and the link moved and made again", async () => {
    put("elsewhere");
    unlinkSync(at("server/.env"));
    symlinkSync(at("elsewhere"), at("server/.env"));
    const originOf = await record();
    copyFileSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBe("server/.env");
    symlinkSync(readlinkSync(at("server/.env")), at("api/link"));
    expect(originOf("api/link")).toBeUndefined();
    unlinkSync(at("server/.env"));
    expect(originOf("api/link")).toBe("server/.env");
    expect(originOf("api/.env")).toBe("server/.env");
  });

  it.skipIf(process.platform === "win32")("takes no new link to a recorded file for it", async () => {
    const originOf = await record();
    symlinkSync(at("server/.env"), at("api/.env"));
    expect(originOf("api/.env")).toBeUndefined();
  });
});
