/**
 * The pure decisions behind `package-win.mjs`: argument parsing, artifact and
 * folder names, the executable's version resource, the icon file, the pinned
 * rcedit download and signtool's arguments. No I/O, so the unit tests run them
 * on every OS; the script does the Windows work.
 *
 * Shared with the Mac build (package-mac-model.mjs): the app name, the file
 * filter, the generated package.json and the forbidden-entries check, so both
 * systems ship the same app code.
 */
import { posix } from "node:path";

import { APP_NAME } from "./package-mac-model.mjs";

export { APP_NAME };
export const WIN_ARCHES = ["x64", "arm64"];
/** The app's executable; Electron's own is `electron.exe`. */
export const WIN_EXECUTABLE = `${APP_NAME}.exe`;
export const COMPANY = "En Dash Consulting";
export const DESCRIPTION = "n-dx Desktop";
/** Sizes Windows picks from for Explorer, the taskbar, Start and Alt+Tab, at every scale. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
/** Electron's sample app, replaced by n-dx's own code in `resources/app`. */
export const ELECTRON_REMOVALS = ["resources/default_app.asar"];

/**
 * Electron's fuses: one byte each ('0' off, '1' on, 'r' removed) after this
 * sentinel, a version byte and a count byte, in the main executable. The
 * layout is the one `@electron/fuses` writes, without the dependency.
 */
export const FUSE_SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";

/**
 * Fuses turned off before signing, so the signed `n-dx Desktop.exe` cannot be
 * used as a signed Node.js to run someone else's script: `ELECTRON_RUN_AS_NODE`,
 * `NODE_OPTIONS`, and `--inspect`/`--inspect-brk`. The app uses none of them; the
 * smoke test drives it through Chromium's `--remote-debugging-port`, which no
 * fuse governs. Index → name, as in `@electron/fuses`' FuseV1Options.
 */
export const FUSES_OFF = { 0: "RunAsNode", 2: "EnableNodeOptionsEnvironmentVariable", 3: "EnableNodeCliInspectArguments" };

/**
 * A copy of the executable with {@link FUSES_OFF} turned off. Refuses an
 * executable without exactly one fuse wire, a wire of another version, or one
 * where a fuse to turn off is missing or removed: better no build than an app
 * signed with its fuses on.
 * @param {Buffer} exe
 * @returns {Buffer}
 */
export function disableFuses(exe) {
  const sentinel = Buffer.from(FUSE_SENTINEL, "latin1");
  const at = exe.indexOf(sentinel);
  if (at < 0) throw new Error("the Electron executable has no fuse wire");
  if (exe.indexOf(sentinel, at + 1) >= 0) throw new Error("the Electron executable has more than one fuse wire");
  const version = exe[at + sentinel.length];
  const count = exe[at + sentinel.length + 1];
  if (version !== 1) throw new Error(`unknown Electron fuse wire version ${version}`);
  const out = Buffer.from(exe);
  for (const [index, name] of Object.entries(FUSES_OFF)) {
    const i = Number(index);
    const offset = at + sentinel.length + 2 + i;
    if (i >= count || (out[offset] !== 0x30 && out[offset] !== 0x31)) throw new Error(`the Electron fuse ${name} is missing or removed`);
    out[offset] = 0x30;
  }
  return out;
}

/** The fuses of an executable as a string of '0' / '1' / 'r', for checks and logs. */
export function readFuses(exe) {
  const sentinel = Buffer.from(FUSE_SENTINEL, "latin1");
  const at = exe.indexOf(sentinel);
  if (at < 0) return null;
  const count = exe[at + sentinel.length + 1];
  return exe.subarray(at + sentinel.length + 2, at + sentinel.length + 2 + count).toString("latin1");
}

/**
 * rcedit sets the executable's icon and version resource. No npm package (the
 * `rcedit` package pulls in `cross-spawn`); the release binary is downloaded
 * once and must match this digest. It is the same file the `rcedit` npm
 * package 5.0.2 ships in `bin/`, which was checked against this download.
 */
export const RCEDIT = {
  version: "2.0.0",
  url: "https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe",
  sha256: "3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a",
};

/** RFC 3161 timestamp server used when none is named; any CA's will do. */
export const DEFAULT_TIMESTAMP_URL = "http://timestamp.digicert.com";

/**
 * @param {string[]} argv arguments after the script name
 * @param {{ platform: string, defaultOut: string }} env
 * `--dir` stops at the app folder (`<out>/win32-<arch>/n-dx Desktop/`), for
 * the smoke test; without it each architecture ends as a zip. `--reuse-ndx`
 * takes the standalone `ndx.exe` an earlier build left in `dist-exe/` instead
 * of building it again (scripts/standalone-ndx.mjs).
 * @returns {{ arches: string[], out: string, dirOnly: boolean, reuseNdx: boolean }}
 */
export function parseWinArgs(argv, { platform, defaultOut }) {
  if (platform !== "win32") {
    throw new Error(`package:win builds a Windows app and runs only on Windows (this is ${platform}).`);
  }
  let arch = "all";
  let out = defaultOut;
  let dirOnly = false;
  let reuseNdx = false;
  for (const arg of argv) {
    if (arg === "--dir") dirOnly = true;
    else if (arg === "--reuse-ndx") reuseNdx = true;
    else if (arg.startsWith("--arch=")) arch = arg.slice("--arch=".length);
    else if (arg.startsWith("--out=")) out = arg.slice("--out=".length);
    else throw new Error(`Unknown option "${arg}". Options: --arch=x64|arm64|all, --out=<dir>, --dir, --reuse-ndx`);
  }
  if (out === "") throw new Error("--out needs a directory");
  if (arch !== "all" && !WIN_ARCHES.includes(arch)) {
    throw new Error(`--arch must be x64, arm64 or all, got "${arch}"`);
  }
  return { arches: arch === "all" ? [...WIN_ARCHES] : [arch], out, dirOnly, reuseNdx };
}

/** `win32-x64`: the label in Windows artifact names, so they never collide with the Mac's `x64`. */
export function winTarget(arch) {
  return `win32-${arch}`;
}

/** `n-dx-Desktop-<version>-win32-<arch>.zip`. */
export function winArtifactName(version, arch) {
  return `${APP_NAME.replace(/[^A-Za-z0-9.-]+/g, "-")}-${version}-${winTarget(arch)}.zip`;
}

/** Windows wants four numeric parts in a file version; a prerelease suffix has no place there. */
export function fileVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) throw new Error(`"${version}" is not a version`);
  return `${match[1]}.${match[2]}.${match[3]}.0`;
}

/** rcedit's arguments for the app's executable: the icon and what Explorer's Details tab shows. */
export function rceditArgs({ exe, ico, version, year }) {
  const strings = [
    ["CompanyName", COMPANY],
    ["FileDescription", DESCRIPTION],
    ["ProductName", APP_NAME],
    ["InternalName", APP_NAME],
    ["OriginalFilename", WIN_EXECUTABLE],
    ["LegalCopyright", `Copyright © ${year} ${COMPANY}`],
  ];
  return [
    exe,
    "--set-icon",
    ico,
    "--set-file-version",
    fileVersion(version),
    "--set-product-version",
    version,
    ...strings.flatMap(([key, value]) => ["--set-version-string", key, value]),
  ];
}

/**
 * signtool's arguments for one file: SHA-256 digest and an RFC 3161 timestamp,
 * with the certificate picked from the user's store by thumbprint, so no
 * password ever appears on a command line.
 */
export function signtoolArgs({ thumbprint, timestampUrl = DEFAULT_TIMESTAMP_URL, file }) {
  if (!/^[0-9A-Fa-f]{40}$/.test(thumbprint ?? "")) throw new Error("the signing thumbprint must be the certificate's 40-character SHA-1 thumbprint");
  return ["sign", "/sha1", thumbprint, "/fd", "sha256", "/tr", timestampUrl, "/td", "sha256", "/d", APP_NAME, file];
}

/** The newest `signtool.exe` for `hostArch` among Windows SDK paths (`…\bin\<10.0.x.y>\<arch>\signtool.exe`). */
export function pickSigntool(paths, hostArch = "x64") {
  const parsed = paths
    .map((raw) => {
      const p = raw.split("\\").join("/");
      const match = /\/bin\/(\d+(?:\.\d+){3})\/([^/]+)\/signtool\.exe$/i.exec(p);
      return match && match[2].toLowerCase() === hostArch ? { raw, parts: match[1].split(".").map(Number) } : null;
    })
    .filter(Boolean);
  parsed.sort((a, b) => {
    for (let i = 0; i < 4; i++) if (a.parts[i] !== b.parts[i]) return b.parts[i] - a.parts[i];
    return 0;
  });
  return parsed[0]?.raw ?? null;
}

/**
 * Files in the app folder that get an Authenticode signature: the executables.
 * Electron's DLLs are left as Electron ships them (electron-builder's default too).
 */
export function signableFiles(relPaths) {
  return relPaths.filter((p) => /\.exe$/i.test(p));
}

/**
 * An `.ico` holding each image as PNG (Windows Vista and later read PNG
 * entries at every size). `images` are `{ size, png }`, smallest first.
 * @param {{ size: number, png: Buffer }[]} images
 */
export function encodeIco(images) {
  if (images.length === 0 || images.length > 255) throw new Error("an icon needs 1 to 255 images");
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error(`icon size ${size} is out of range`);
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size === 256 ? 0 : size, 0); // 0 means 256
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // no palette
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

/**
 * Box-filter `rgba` (`from`×`from`) down to `to`×`to`, averaging in
 * premultiplied alpha so transparent pixels do not darken the edges.
 */
export function downscale(rgba, from, to) {
  if (from % to !== 0) {
    // Not a whole factor: sample the nearest covering cells, area-weighted.
    return areaScale(rgba, from, to);
  }
  const k = from / to;
  const out = Buffer.alloc(to * to * 4);
  for (let y = 0; y < to; y++) {
    for (let x = 0; x < to; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < k; dy++) {
        for (let dx = 0; dx < k; dx++) {
          const i = ((y * k + dy) * from + (x * k + dx)) * 4;
          const alpha = rgba[i + 3];
          r += rgba[i] * alpha;
          g += rgba[i + 1] * alpha;
          b += rgba[i + 2] * alpha;
          a += alpha;
        }
      }
      writePixel(out, (y * to + x) * 4, r, g, b, a, k * k);
    }
  }
  return out;
}

function areaScale(rgba, from, to) {
  const out = Buffer.alloc(to * to * 4);
  const scale = from / to;
  for (let y = 0; y < to; y++) {
    for (let x = 0; x < to; x++) {
      const x0 = x * scale;
      const y0 = y * scale;
      const x1 = x0 + scale;
      const y1 = y0 + scale;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let area = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const w = (Math.min(x1, sx + 1) - Math.max(x0, sx)) * wy;
          const i = (sy * from + sx) * 4;
          const alpha = rgba[i + 3] * w;
          r += rgba[i] * alpha;
          g += rgba[i + 1] * alpha;
          b += rgba[i + 2] * alpha;
          a += alpha;
          area += w;
        }
      }
      writePixel(out, (y * to + x) * 4, r, g, b, a, area);
    }
  }
  return out;
}

function writePixel(out, i, r, g, b, a, area) {
  if (a === 0) return; // stays transparent black
  out[i] = Math.round(r / a);
  out[i + 1] = Math.round(g / a);
  out[i + 2] = Math.round(b / a);
  out[i + 3] = Math.round(a / area);
}

/**
 * The executable to start for a packaged app: `n-dx Desktop.app` on macOS, or
 * a Windows app folder (or its `n-dx Desktop.exe` itself).
 * @param {string} appPath
 * @param {string} macExecutable `APP_EXECUTABLE` from package-mac-model.mjs
 */
export function packagedExecutable(appPath, macExecutable) {
  const p = appPath.replace(/[\\/]+$/, "");
  if (p.endsWith(".app")) return [p, "Contents", "MacOS", macExecutable];
  if (posix.basename(p.split("\\").join("/")).toLowerCase() === WIN_EXECUTABLE.toLowerCase()) return [p];
  return [p, WIN_EXECUTABLE];
}
