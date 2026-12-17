/**
 * Unit tests for the standalone executable build (scripts/build-exe.mjs) and
 * the payload half of its launcher (scripts/exe/launcher.cjs).
 *
 * Building a real executable takes a pnpm deploy and a ~100 MB Node binary,
 * so these cover the parts that can go wrong quietly: what is left out of the
 * payload, the pack/unpack round trip, and reading Node's release tarballs.
 */

import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSealedLoaderSupport, extractFromTar, isPrunable, packFiles, parseTargets, hostTarget, seaConfig, stripAuthenticode, TARGETS } from "../../scripts/build-exe.mjs";

const { unpack, untrustedCacheRoot, runtimeDirName, sealedRuntimeRoot, sealedRuntime, isInsideReal } = createRequire(import.meta.url)("../../scripts/exe/launcher.cjs");

describe("isPrunable", () => {
  it("drops source maps and third-party declarations and Markdown", () => {
    expect(isPrunable("node_modules/zod/index.js.map")).toBe(true);
    expect(isPrunable("node_modules/zod/index.d.ts")).toBe(true);
    expect(isPrunable("node_modules/zod/index.d.cts")).toBe(true);
    expect(isPrunable("node_modules/zod/README.md")).toBe(true);
  });

  it("keeps what runs, including n-dx's own Markdown", () => {
    expect(isPrunable("node_modules/zod/index.js")).toBe(false);
    expect(isPrunable("node_modules/@n-dx/core/assistant-assets/project-guidance.md")).toBe(false);
    expect(isPrunable("node_modules/@n-dx/core/cli.js")).toBe(false);
  });

  it("keeps TypeScript's lib declarations, which the compiler API loads", () => {
    expect(isPrunable("node_modules/typescript/lib/lib.es2022.d.ts")).toBe(false);
  });
});

describe("packFiles → launcher unpack", () => {
  let dir;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("round-trips nested files byte for byte", () => {
    dir = mkdtempSync(join(tmpdir(), "ndx-exe-"));
    const files = [
      { rel: "node_modules/@n-dx/core/cli.js", data: Buffer.from("#!/usr/bin/env node\nconsole.log(1);\n") },
      { rel: "node_modules/zod/index.js", data: Buffer.from("export {};\n") },
      { rel: "empty.txt", data: Buffer.alloc(0) },
    ];
    unpack(packFiles(files), dir);
    for (const { rel, data } of files) {
      expect(readFileSync(join(dir, rel)).equals(data)).toBe(true);
    }
    if (process.platform !== "win32") {
      // A shebang marks a file executable.
      expect(statSync(join(dir, "node_modules/@n-dx/core/cli.js")).mode & 0o111).not.toBe(0);
    }
  });

  it("refuses an entry that escapes the target directory", () => {
    dir = mkdtempSync(join(tmpdir(), "ndx-exe-"));
    const payload = packFiles([{ rel: "../escape.js", data: Buffer.from("x") }]);
    expect(() => unpack(payload, join(dir, "rt"))).toThrow(/escapes/);
  });
});

/** A one-entry ustar archive. */
function tarWith(name, body, { prefix = "" } = {}) {
  const header = Buffer.alloc(512);
  header.write(name, 0, "utf8");
  header.write(body.length.toString(8).padStart(11, "0"), 124, "utf8");
  header.write("0", 156, "utf8");
  header.write("ustar", 257, "utf8");
  if (prefix) header.write(prefix, 345, "utf8");
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return Buffer.concat([header, padded, Buffer.alloc(1024)]);
}

/** A pax extended header naming the entry that follows. */
function paxPath(path) {
  const record = (() => {
    const tail = ` path=${path}\n`;
    let len = tail.length + 2;
    while (`${len}${tail}`.length !== len) len += 1;
    return `${len}${tail}`;
  })();
  const header = Buffer.alloc(512);
  header.write("PaxHeader", 0, "utf8");
  header.write(record.length.toString(8).padStart(11, "0"), 124, "utf8");
  header.write("x", 156, "utf8");
  const body = Buffer.alloc(Math.ceil(record.length / 512) * 512);
  body.write(record, 0, "utf8");
  return Buffer.concat([header, body]);
}

describe("extractFromTar", () => {
  it("finds the node binary by suffix", () => {
    const tar = tarWith("node-v24.0.0-linux-x64/bin/node", Buffer.from("ELF"));
    expect(extractFromTar(tar, "/bin/node").toString()).toBe("ELF");
  });

  it("joins the ustar prefix to the name", () => {
    const tar = tarWith("bin/node", Buffer.from("MACHO"), { prefix: "node-v24.0.0-darwin-arm64" });
    expect(extractFromTar(tar, "/bin/node").toString()).toBe("MACHO");
  });

  it("takes the name from a pax header", () => {
    const tar = Buffer.concat([paxPath("node-v24.0.0-linux-arm64/bin/node"), tarWith("truncated-name", Buffer.from("ARM"))]);
    expect(extractFromTar(tar, "/bin/node").toString()).toBe("ARM");
  });

  it("reports a missing entry", () => {
    const tar = tarWith("node-v24.0.0-linux-x64/README.md", Buffer.from("hi"));
    expect(() => extractFromTar(tar, "/bin/node")).toThrow(/not found/);
  });
});

describe("parseTargets", () => {
  it("defaults to this machine", () => {
    expect(parseTargets([])).toEqual([hostTarget()]);
  });

  it("accepts a list and 'all'", () => {
    expect(parseTargets(["--target=linux-x64,darwin-arm64"])).toEqual(["linux-x64", "darwin-arm64"]);
    expect(parseTargets(["--target=all"])).toEqual(TARGETS);
  });

  it("rejects an unknown target", () => {
    expect(() => parseTargets(["--target=freebsd-x64"])).toThrow(/unknown target/);
  });

  it("rejects an empty list, which an unset variable gives, instead of building nothing", () => {
    expect(() => parseTargets(["--target="])).toThrow(/names no target/);
    expect(() => parseTargets(["--target= , "])).toThrow(/names no target/);
  });
});

describe("the Standalone executables workflow", () => {
  const workflow = readFileSync(join(import.meta.dirname, "../../.github/workflows/standalone-exe.yml"), "utf8").replace(/\r\n/g, "\n");
  const build = workflow.slice(workflow.indexOf("\n  build:"), workflow.indexOf("\n  attach:"));

  it("runs every build step under bash, so $TARGET is the environment variable on Windows too", () => {
    expect(build).toMatch(/\n    defaults:\n      run:\n        shell: bash\n/);
    expect(build).toContain('node scripts/build-exe.mjs --target="$TARGET"');
    expect(build).not.toMatch(/shell: (pwsh|powershell|cmd)/);
  });

  it("runs ndx init in a pseudo-terminal with no node on PATH, where its animated path starts subprocesses", () => {
    const step = build.slice(build.indexOf("name: Smoke test init in a terminal without Node"));
    expect(step).toContain("PATH=/usr/bin:/bin");
    expect(step).toContain("command -v node");
    expect(step).toMatch(/script -q \/dev\/null/);
    expect(step).toMatch(/script -qec/);
    expect(step).toContain('[ ! -f "$proj/CLAUDE.md" ]');
  });
});

/** A minimal PE32+ image: headers, a body, and optionally an 8-byte-aligned certificate table at the end. */
function peImage({ certificate = true } = {}) {
  const pe = 0x80;
  const optional = pe + 24;
  const security = optional + 112 + 4 * 8;
  const body = 0x200;
  const table = certificate ? Buffer.alloc(0x48, 0xcc) : Buffer.alloc(0);
  const image = Buffer.concat([Buffer.alloc(body), table]);
  image.write("MZ", 0, "latin1");
  image.writeUInt32LE(pe, 0x3c);
  image.write("PE\0\0", pe, "latin1");
  image.writeUInt16LE(0x20b, optional);
  image.writeUInt32LE(0x1234, optional + 64); // CheckSum
  if (certificate) {
    image.writeUInt32LE(body, security);
    image.writeUInt32LE(table.length, security + 4);
  }
  return { image, optional, security, body };
}

describe("stripAuthenticode", () => {
  it("drops the certificate table and its directory entry, so signtool can sign the result", () => {
    const { image, optional, security, body } = peImage();
    const out = stripAuthenticode(image);
    expect(out.length).toBe(body);
    expect(out.readUInt32LE(security)).toBe(0);
    expect(out.readUInt32LE(security + 4)).toBe(0);
    expect(out.readUInt32LE(optional + 64)).toBe(0);
    expect(image.readUInt32LE(security)).toBe(body); // the input is not modified
  });

  it("returns an unsigned image unchanged", () => {
    const { image } = peImage({ certificate: false });
    expect(stripAuthenticode(image)).toBe(image);
  });

  it("refuses what is not a PE image, or a table past the end", () => {
    expect(() => stripAuthenticode(Buffer.alloc(0x100))).toThrow(/MZ/);
    const { image, security } = peImage();
    image.writeUInt32LE(0xffff, security + 4);
    expect(() => stripAuthenticode(image)).toThrow(/past the end/);
  });

  it.runIf(process.platform === "win32")("removes the signature of the real node.exe", () => {
    const node = readFileSync(process.execPath);
    const out = stripAuthenticode(node);
    expect(out.length).toBeLessThan(node.length);
    expect(stripAuthenticode(out)).toBe(out);
  });
});

describe("untrustedCacheRoot", () => {
  const dir = (uid, mode, gid = uid) => () => ({ uid, gid, mode: 0o40000 | mode, isDirectory: () => true });

  it("trusts a directory this user owns and only this user can write, as created (0700) or an older 0755", () => {
    expect(untrustedCacheRoot("/home/u/.cache/n-dx/runtime", { platform: "linux", uid: 1000, gid: 1000, stat: dir(1000, 0o700) })).toBeNull();
    expect(untrustedCacheRoot("/home/u/.cache/n-dx/runtime", { platform: "darwin", uid: 501, gid: 20, stat: dir(501, 0o755, 20) })).toBeNull();
    // umask 002 with the user's own group, Ubuntu's default.
    expect(untrustedCacheRoot("/home/u/ndx-cache", { platform: "linux", uid: 1000, gid: 1000, stat: dir(1000, 0o775) })).toBeNull();
  });

  it("refuses one another user owns or others can write, so nobody can plant a runtime that runs as this user", () => {
    expect(untrustedCacheRoot("/tmp/ndx", { platform: "linux", uid: 1000, gid: 1000, stat: dir(1001, 0o700) })).toMatch(/another user/);
    expect(untrustedCacheRoot("/tmp/ndx", { platform: "linux", uid: 1000, gid: 1000, stat: dir(1000, 0o1777) })).toMatch(/written by other users \(mode 777\)/);
    // A shared group, such as staff on macOS.
    expect(untrustedCacheRoot("/srv/ndx", { platform: "darwin", uid: 501, gid: 501, stat: dir(501, 0o775, 20) })).toMatch(/written by other users/);
    expect(untrustedCacheRoot("/x", { platform: "linux", uid: 0, gid: 0, stat: () => ({ uid: 0, gid: 0, mode: 0o100600, isDirectory: () => false }) })).toMatch(/not a directory/);
  });

  it("leaves Windows to LOCALAPPDATA's ACL", () => {
    expect(untrustedCacheRoot("C:\\x", { platform: "win32", stat: () => { throw new Error("not called"); } })).toBeNull();
  });
});

describe("assertSealedLoaderSupport", () => {
  it("fails a sealed build on a Node without module.registerHooks, naming the Node it needs", () => {
    expect(() => assertSealedLoaderSupport({}, "v22.14.0")).toThrow(/module\.registerHooks \(22\.15 or newer on 22, 23\.5 or newer\).*v22\.14\.0/);
    expect(() => assertSealedLoaderSupport({ registerHooks() {} }, "v22.15.0")).not.toThrow();
  });
});

describe("seaConfig", () => {
  it("stops NODE_OPTIONS in the sealed copy only", () => {
    expect(seaConfig({ sealed: true }).execArgvExtension).toBe("none");
    expect(seaConfig()).not.toHaveProperty("execArgvExtension");
  });
});

describe("the sealed runtime of n-dx Desktop's Mac app", () => {
  const manifest = { version: "1.2.3", hash: "ab".repeat(32) };
  const exe = "/Applications/n-dx Desktop.app/Contents/MacOS/ndx";
  const root = "/Applications/n-dx Desktop.app/Contents/Resources/ndx-runtime";

  it("is used only for an executable in <name>.app/Contents/MacOS on macOS whose bundle has ndx-runtime", () => {
    const has = (p) => p === root;
    expect(sealedRuntimeRoot(exe, { platform: "darwin", isDirectory: has })).toBe(root);
    // Every other OS, a copy outside a bundle, and a bundle without a runtime: the plain standalone path.
    expect(sealedRuntimeRoot(exe, { platform: "linux", isDirectory: has })).toBeNull();
    expect(sealedRuntimeRoot("/usr/local/bin/ndx", { platform: "darwin", isDirectory: () => true })).toBeNull();
    expect(sealedRuntimeRoot("/x/Contents/MacOS/ndx", { platform: "darwin", isDirectory: () => true })).toBeNull();
    expect(sealedRuntimeRoot(exe, { platform: "darwin", isDirectory: () => false })).toBeNull();
  });

  it("is the directory named for this executable's payload, with a marker naming the same hash", () => {
    expect(runtimeDirName(manifest)).toBe(`1.2.3-${"ab".repeat(8)}`);
    expect(sealedRuntime(manifest, root, { readFile: () => `${manifest.hash}\n` })).toEqual({ dir: `${root}/${runtimeDirName(manifest)}` });
  });

  it("is an error, never a reason to unpack, when it is missing or another build's", () => {
    const missing = () => {
      throw new Error("ENOENT");
    };
    expect(sealedRuntime(manifest, root, { readFile: missing })).toEqual({ error: expect.stringMatching(/is missing/) });
    expect(sealedRuntime(manifest, root, { readFile: () => `${"cd".repeat(32)}\n` })).toEqual({ error: expect.stringMatching(/not the one this ndx was built with/) });
  });

  it("runs only scripts inside it, links followed", () => {
    const base = mkdtempSync(join(tmpdir(), "ndx-sealed-"));
    try {
      const runtime = join(base, "runtime");
      mkdirSync(join(runtime, "node_modules"), { recursive: true });
      writeFileSync(join(runtime, "node_modules", "cli.js"), "");
      writeFileSync(join(base, "outside.js"), "");
      expect(isInsideReal(join(runtime, "node_modules", "cli.js"), runtime)).toBe(true);
      expect(isInsideReal(join(base, "outside.js"), runtime)).toBe(false);
      expect(isInsideReal(join(runtime, "..", "outside.js"), runtime)).toBe(false);
      expect(isInsideReal(runtime, runtime)).toBe(false);
      if (process.platform !== "win32") {
        symlinkSync(join(base, "outside.js"), join(runtime, "link.js"));
        expect(isInsideReal(join(runtime, "link.js"), runtime)).toBe(false);
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
