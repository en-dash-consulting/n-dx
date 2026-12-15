import { inflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { CANVAS, encodePng, renderPixels } from "../../scripts/make-icon.mjs";
import { APP_EXECUTABLE, artifactName } from "../../scripts/package-mac-model.mjs";
import {
  FUSE_SENTINEL,
  disableFuses,
  readFuses,
  ICO_SIZES,
  RCEDIT,
  WIN_EXECUTABLE,
  downscale,
  encodeIco,
  fileVersion,
  packagedExecutable,
  parseWinArgs,
  pickSigntool,
  rceditArgs,
  signableFiles,
  signtoolArgs,
  winArtifactName,
} from "../../scripts/package-win-model.mjs";

const env = { platform: "win32", defaultOut: "release" };

describe("parseWinArgs", () => {
  it("runs only on Windows", () => {
    expect(() => parseWinArgs([], { ...env, platform: "darwin" })).toThrow(/runs only on Windows \(this is darwin\)/);
  });

  it("builds both architectures by default and one when asked", () => {
    expect(parseWinArgs([], env)).toEqual({ arches: ["x64", "arm64"], out: "release", dirOnly: false, reuseNdx: false });
    expect(parseWinArgs(["--arch=arm64", "--out=dist-win", "--dir", "--reuse-ndx"], env)).toEqual({ arches: ["arm64"], out: "dist-win", dirOnly: true, reuseNdx: true });
  });

  it("refuses what it does not know", () => {
    expect(() => parseWinArgs(["--arch=ia32"], env)).toThrow(/x64, arm64 or all/);
    expect(() => parseWinArgs(["--out="], env)).toThrow(/needs a directory/);
    expect(() => parseWinArgs(["--archive"], env)).toThrow(/Unknown option "--archive"/);
  });
});

describe("names", () => {
  it("never collides with the Mac's artifacts in one release", () => {
    expect(winArtifactName("1.2.0", "x64")).toBe("n-dx-Desktop-1.2.0-win32-x64.zip");
    expect(winArtifactName("1.2.0", "x64")).not.toBe(artifactName("1.2.0", "x64", "zip"));
    expect(winArtifactName("1.2.0-beta.1", "arm64")).toMatch(/^[A-Za-z0-9._-]+\.zip$/);
  });

  it("gives Windows a four-part file version and keeps the full version as the product version", () => {
    expect(fileVersion("1.2.3")).toBe("1.2.3.0");
    expect(fileVersion("1.2.3-beta.4")).toBe("1.2.3.0");
    expect(() => fileVersion("one")).toThrow(/not a version/);
    const args = rceditArgs({ exe: "app.exe", ico: "icon.ico", version: "1.2.3-beta.4", year: 2026 });
    expect(args.slice(0, 7)).toEqual(["app.exe", "--set-icon", "icon.ico", "--set-file-version", "1.2.3.0", "--set-product-version", "1.2.3-beta.4"]);
    const strings = Object.fromEntries(
      args.flatMap((a, i) => (a === "--set-version-string" ? [[args[i + 1], args[i + 2]]] : [])),
    );
    expect(strings).toMatchObject({ ProductName: "n-dx Desktop", OriginalFilename: WIN_EXECUTABLE, CompanyName: "En Dash Consulting", LegalCopyright: "Copyright © 2026 En Dash Consulting" });
  });

  it("finds the binary of a packaged Mac app, a Windows app folder, or the exe itself", () => {
    expect(packagedExecutable("/r/arm64/n-dx Desktop.app", APP_EXECUTABLE)).toEqual(["/r/arm64/n-dx Desktop.app", "Contents", "MacOS", APP_EXECUTABLE]);
    expect(packagedExecutable("C:\\r\\win32-x64\\n-dx Desktop\\", APP_EXECUTABLE)).toEqual(["C:\\r\\win32-x64\\n-dx Desktop", WIN_EXECUTABLE]);
    expect(packagedExecutable("C:\\r\\n-dx Desktop\\n-dx Desktop.exe", APP_EXECUTABLE)).toEqual(["C:\\r\\n-dx Desktop\\n-dx Desktop.exe"]);
  });
});

describe("rcedit", () => {
  it("is pinned to one release file by digest", () => {
    expect(RCEDIT.url).toBe(`https://github.com/electron/rcedit/releases/download/v${RCEDIT.version}/rcedit-x64.exe`);
    expect(RCEDIT.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("signing", () => {
  const thumbprint = "0123456789ABCDEF0123456789ABCDEF01234567";

  it("signs by store thumbprint with SHA-256 and an RFC 3161 timestamp, never a password", () => {
    const args = signtoolArgs({ thumbprint, file: "app.exe" });
    expect(args).toEqual(["sign", "/sha1", thumbprint, "/fd", "sha256", "/tr", "http://timestamp.digicert.com", "/td", "sha256", "/d", "n-dx Desktop", "app.exe"]);
    expect(args).not.toContain("/p");
    expect(args).not.toContain("/f");
    expect(signtoolArgs({ thumbprint, timestampUrl: "http://ts.example", file: "a.exe" })).toContain("http://ts.example");
  });

  it("refuses a thumbprint that is not one", () => {
    for (const bad of [undefined, "", "abc", `${thumbprint}0`, "x".repeat(40)]) {
      expect(() => signtoolArgs({ thumbprint: bad, file: "a.exe" }), String(bad)).toThrow(/thumbprint/);
    }
  });

  it("signs the executables and leaves Electron's DLLs as shipped", () => {
    expect(signableFiles(["n-dx Desktop.exe", "ffmpeg.dll", "resources\\app\\dist\\main.js", "sub\\tool.EXE"])).toEqual(["n-dx Desktop.exe", "sub\\tool.EXE"]);
  });

  it("picks the newest Windows SDK signtool for the host", () => {
    const sdk = (ver: string, arch: string) => `C:\\Program Files (x86)\\Windows Kits\\10\\bin\\${ver}\\${arch}\\signtool.exe`;
    const paths = [sdk("10.0.19041.0", "x64"), sdk("10.0.26100.0", "x64"), sdk("10.0.26100.0", "arm64"), sdk("10.0.22621.0", "x64")];
    expect(pickSigntool(paths, "x64")).toBe(sdk("10.0.26100.0", "x64"));
    expect(pickSigntool(paths, "arm64")).toBe(sdk("10.0.26100.0", "arm64"));
    expect(pickSigntool([], "x64")).toBeNull();
  });
});

describe("the icon", () => {
  it("writes an .ico whose directory points at each PNG", () => {
    const images = [16, 256].map((size) => ({ size, png: Buffer.from(`png-${size}`) }));
    const ico = encodeIco(images);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(2);
    expect(ico.readUInt8(6)).toBe(16);
    expect(ico.readUInt8(6 + 16)).toBe(0); // 256 is written as 0
    const offset = ico.readUInt32LE(6 + 16 + 12);
    const length = ico.readUInt32LE(6 + 16 + 8);
    expect(ico.subarray(offset, offset + length).toString()).toBe("png-256");
    expect(() => encodeIco([])).toThrow();
    expect(() => encodeIco([{ size: 512, png: Buffer.alloc(1) }])).toThrow(/out of range/);
  });

  it("covers the sizes Windows asks for, up to 256", () => {
    expect(ICO_SIZES).toContain(16);
    expect(ICO_SIZES).toContain(32);
    expect(ICO_SIZES).toContain(48);
    expect(Math.max(...ICO_SIZES)).toBe(256);
  });

  it("scales Rex down keeping its colours and transparent corners", () => {
    const pixels = renderPixels();
    for (const size of [256, 48, 20]) {
      const small = downscale(pixels, CANVAS, size);
      expect(small.length).toBe(size * size * 4);
      expect(small[3]).toBe(0); // the corner stays transparent
      const centre = ((size >> 1) * size + (size >> 1)) * 4;
      expect(small[centre + 3]).toBe(255); // the middle is opaque
      // Decodes as a PNG of the right size.
      const png = encodePng(small, size, size);
      expect(png.readUInt32BE(16)).toBe(size);
      expect(inflateSync(png.subarray(41, png.length - 12)).length).toBe((size * 4 + 1) * size);
    }
  });
});

describe("disableFuses", () => {
  const wire = (fuses: string, version = 1) =>
    Buffer.concat([Buffer.from("MZ...head..."), Buffer.from(FUSE_SENTINEL, "latin1"), Buffer.from([version, fuses.length]), Buffer.from(fuses, "latin1"), Buffer.from("...tail")]);

  it("turns RunAsNode, NODE_OPTIONS and --inspect off and leaves every other fuse and byte alone", () => {
    const exe = wire("101100011");
    const out = disableFuses(exe);
    expect(readFuses(out)).toBe("000000011");
    expect(out.length).toBe(exe.length);
    expect(readFuses(exe)).toBe("101100011"); // the input is not modified
    expect(Buffer.compare(out.subarray(0, 12), exe.subarray(0, 12))).toBe(0);
  });

  it("refuses a missing, doubled or unknown wire, or a fuse it must turn off that was removed", () => {
    expect(() => disableFuses(Buffer.from("no wire here"))).toThrow(/no fuse wire/);
    expect(() => disableFuses(Buffer.concat([wire("1011"), wire("1011")]))).toThrow(/more than one/);
    expect(() => disableFuses(wire("1011", 2))).toThrow(/version 2/);
    expect(() => disableFuses(wire("1r11"))).not.toThrow();
    expect(() => disableFuses(wire("10r1"))).toThrow(/EnableNodeOptionsEnvironmentVariable/);
    expect(() => disableFuses(wire("101"))).toThrow(/EnableNodeCliInspectArguments/);
  });
});
