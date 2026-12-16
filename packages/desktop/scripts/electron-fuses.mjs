/**
 * Electron's fuses, set before the app is signed: both packaging scripts turn
 * off the ones that would let the signed app run someone else's script as
 * Node.js. On Windows the wire is in `n-dx Desktop.exe`; on macOS in
 * `Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework`.
 *
 *   node scripts/electron-fuses.mjs --check <file>...
 *
 * exits non-zero when any of those fuses is on in a file, for the release
 * workflow's checks of what ships.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Electron's fuses: one byte each ('0' off, '1' on, 'r' removed) after this
 * sentinel, a version byte and a count byte, in Electron's own binary. The
 * layout is the one `@electron/fuses` writes, without the dependency.
 */
export const FUSE_SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";

/**
 * Fuses turned off before signing, so the signed app (`n-dx Desktop.exe`, or
 * Electron Framework inside `n-dx Desktop.app`) cannot be used as a signed Node.js to run someone else's script: `ELECTRON_RUN_AS_NODE`,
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

/** The names of the {@link FUSES_OFF} fuses still on in `exe`, or null when it has no fuse wire. */
export function fusesStillOn(exe) {
  const fuses = readFuses(exe);
  if (fuses === null) return null;
  return Object.entries(FUSES_OFF)
    .filter(([index]) => fuses[Number(index)] !== "0")
    .map(([, name]) => name);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv[2] === "--check") {
  let bad = 0;
  for (const file of process.argv.slice(3)) {
    const on = fusesStillOn(readFileSync(file));
    if (on === null || on.length > 0) {
      console.error(`::error::${file}: ${on === null ? "no Electron fuse wire" : `fuses still on: ${on.join(", ")}`}`);
      bad += 1;
    } else console.log(`${file}: RunAsNode, NODE_OPTIONS and --inspect off`);
  }
  if (bad > 0 || process.argv.length < 4) process.exit(1);
}
