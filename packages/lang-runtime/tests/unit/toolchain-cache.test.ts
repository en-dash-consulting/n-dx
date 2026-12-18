import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { installToolchain, TOOLCHAIN_PLATFORM, WASM_TOOLCHAIN } from "../../scripts/build-grammars.mjs";

/**
 * A gzipped ustar archive of `entries` (a name ending in `/` is a directory),
 * built in-process so the fixture never depends on whichever `tar` comes first
 * on PATH: Git for Windows' GNU tar fails to write one to a `C:` path.
 */
function tarGz(entries: { name: string; body?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const { name, body = "" } of entries) {
    const dir = name.endsWith("/");
    const data = Buffer.from(body);
    const header = Buffer.alloc(512);
    const octal = (offset: number, width: number, value: number) =>
      header.write(`${value.toString(8).padStart(width - 1, "0")}\0`, offset, width, "ascii");
    header.write(name, 0, 100, "ascii");
    octal(100, 8, dir ? 0o755 : 0o644);
    octal(108, 8, 0); octal(116, 8, 0);
    octal(124, 12, data.length);
    octal(136, 12, 0);
    header.write(dir ? "5" : "0", 156, 1, "ascii");
    header.write("ustar\u000000", 257, 8, "ascii");
    // The checksum is summed with its own field read as eight spaces.
    header.fill(0x20, 148, 156);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

const roots: string[] = [];
afterEach(() => { vi.unstubAllGlobals(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it("uses a matching extracted marker without fetching or hashing its obsolete archive", async () => {
  const root = mkdtempSync(join(tmpdir(), "toolchain-cache-")); roots.push(root);
  const key = "linux-x64";
  const platform = TOOLCHAIN_PLATFORM[key]!;
  const tool = WASM_TOOLCHAIN.binaryen;
  const base = `binaryen-${tool.version}-${platform}`;
  const dir = join(root, base); mkdirSync(dir);
  writeFileSync(join(dir, ".n-dx-sha256"), tool.sha256[platform]);
  writeFileSync(join(root, `${base}.tar.gz`), "an obsolete archive that cannot match the checksum");
  const fetch = vi.fn(() => { throw new Error("unexpected download"); }); vi.stubGlobal("fetch", fetch);
  expect(await installToolchain("binaryen", key, root)).toBe(dir);
  expect(fetch).not.toHaveBeenCalled();
  expect(existsSync(join(root, `${base}.tar.gz`))).toBe(false);
});

it.each([undefined, "mismatched"])("downloads and extracts when the marker is %s, then removes the archive", async (marker) => {
  const root = mkdtempSync(join(tmpdir(), "toolchain-cache-")); roots.push(root);
  const bytes = tarGz([{ name: "tool/" }, { name: "tool/bin/" }, { name: "tool/bin/tool", body: "verified tool" }]);
  const expected = createHash("sha256").update(bytes).digest("hex");
  const key = "linux-x64"; const platform = TOOLCHAIN_PLATFORM[key]!; const tool = WASM_TOOLCHAIN.binaryen;
  const old = tool.sha256[platform]; tool.sha256[platform] = expected;
  const base = `binaryen-${tool.version}-${platform}`; const dir = join(root, base);
  if (marker) { mkdirSync(dir); writeFileSync(join(dir, ".n-dx-sha256"), marker); }
  const fetch = vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes })); vi.stubGlobal("fetch", fetch);
  try {
    expect(await installToolchain("binaryen", key, root)).toBe(dir);
    expect(readFileSync(join(dir, "bin/tool"), "utf8")).toBe("verified tool");
    expect(readFileSync(join(dir, ".n-dx-sha256"), "utf8")).toBe(expected);
    expect(existsSync(join(root, `${base}.tar.gz`))).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    await installToolchain("binaryen", key, root);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { tool.sha256[platform] = old; }
});

it("keeps the copy another build verified while this one downloaded, never replacing it under that build", async () => {
  const root = mkdtempSync(join(tmpdir(), "toolchain-cache-")); roots.push(root);
  const bytes = Buffer.from("archive bytes this build never needs to extract");
  const expected = createHash("sha256").update(bytes).digest("hex");
  const key = "linux-x64"; const platform = TOOLCHAIN_PLATFORM[key]!; const tool = WASM_TOOLCHAIN.binaryen;
  const old = tool.sha256[platform]; tool.sha256[platform] = expected;
  const base = `binaryen-${tool.version}-${platform}`; const dir = join(root, base);
  const fetch = vi.fn(async () => {
    // The other build finishes first: its extracted, verified directory appears.
    mkdirSync(join(dir, "bin"), { recursive: true });
    writeFileSync(join(dir, "bin/tool"), "the other build's tool");
    writeFileSync(join(dir, ".n-dx-sha256"), expected);
    return { ok: true, arrayBuffer: async () => bytes };
  });
  vi.stubGlobal("fetch", fetch);
  try {
    expect(await installToolchain("binaryen", key, root)).toBe(dir);
    expect(readFileSync(join(dir, "bin/tool"), "utf8")).toBe("the other build's tool");
    expect(readdirSync(root).sort()).toEqual([base]);
  } finally { tool.sha256[platform] = old; }
});

it("leaves no partly extracted directory behind when tar fails", async () => {
  const root = mkdtempSync(join(tmpdir(), "toolchain-cache-")); roots.push(root);
  const bytes = Buffer.from("verified bytes that are not a gzipped tar");
  const expected = createHash("sha256").update(bytes).digest("hex");
  const key = "linux-x64"; const platform = TOOLCHAIN_PLATFORM[key]!; const tool = WASM_TOOLCHAIN.binaryen;
  const old = tool.sha256[platform]; tool.sha256[platform] = expected;
  const base = `binaryen-${tool.version}-${platform}`;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => bytes })));
  try {
    await expect(installToolchain("binaryen", key, root)).rejects.toThrow(/tar failed/);
    // Only the verified download is kept, for the next attempt; no directory claims to be the toolchain.
    expect(readdirSync(root)).toEqual([`${base}.tar.gz`]);
  } finally { tool.sha256[platform] = old; }
});
