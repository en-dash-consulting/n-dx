/**
 * Make sure Electron's binary is on disk before `dev` launches it.
 *
 * Electron is deliberately absent from pnpm's build-script allowlist, so an
 * ordinary `pnpm install` (and CI) never downloads the ~100 MB binary. Only
 * `dev` needs it; this runs electron's own `install.js` when the binary that
 * `require('electron')` points at is missing.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The binary path `require('electron')` yields, or null when it is not installed. */
function resolveElectronBinary(require) {
  try {
    const path = require("electron");
    return typeof path === "string" && existsSync(path) ? path : null;
  } catch (err) {
    // electron's index.js throws exactly when path.txt is absent (not downloaded).
    if (err instanceof Error && /failed to install correctly/i.test(err.message)) return null;
    throw err;
  }
}

/**
 * @param {{ require?: NodeJS.Require, run?: (installJs: string) => number | null }} [deps]
 * @returns {boolean} true when a download was needed and succeeded
 */
export function ensureElectron(deps = {}) {
  const require = deps.require ?? createRequire(import.meta.url);
  if (resolveElectronBinary(require)) return false;

  const installJs = join(dirname(require.resolve("electron/package.json")), "install.js");
  const run =
    deps.run ?? ((file) => spawnSync(process.execPath, [file], { stdio: "inherit" }).status);
  const status = run(installJs);
  if (status !== 0) throw new Error(`electron install.js exited with status ${status}`);
  if (!resolveElectronBinary(require)) {
    throw new Error("electron install.js finished but the binary is still missing");
  }
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (ensureElectron()) console.log("Electron binary downloaded.");
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
