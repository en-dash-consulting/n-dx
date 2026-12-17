/**
 * The `ndx` built into a packaged app: the standalone executable from
 * scripts/build-exe.mjs, with Node.js and every n-dx package inside it, so the
 * app runs on a machine with neither installed.
 *
 * The packaging scripts put it at `Contents/MacOS/ndx` on macOS (beside the
 * app's executable, where Apple puts helper tools) and `resources\ndx\ndx.exe`
 * on Windows.
 *
 * macOS runs it in place: it runs only the runtime sealed in the bundle
 * (src/main/sealed-app.ts), so a copy elsewhere would not run, and a copy is
 * what the seal exists to rule out. Copies earlier versions left in
 * `<userData>/ndx/` are removed. A hub run from the bundle breaks when the app
 * moves, so desktop.ts starts none until the app is in an Applications folder.
 *
 * Windows runs a per-user copy, `<local data>/ndx/<app version>/ndx.exe`,
 * because the hub it starts outlives the app and spawns every project server
 * through its own executable, and Windows will not let a user replace an app
 * folder holding a running executable, which is how a Windows update goes in.
 * Local data is `%LOCALAPPDATA%\n-dx Desktop`, not the roaming `userData`,
 * which a roaming profile would copy to the server at every sign-out.
 */

import { constants } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join, win32 } from "node:path";

export interface BundledNdxInput {
  isPackaged: boolean;
  /** `process.resourcesPath`. */
  resourcesPath: string;
  platform: NodeJS.Platform;
  /** Where the per-user copy goes: {@link localDataDir}. */
  userData: string;
  /** The app's version, which names the per-user copy. */
  appVersion: string;
}

/**
 * The app's machine-local data folder: `%LOCALAPPDATA%\n-dx Desktop` on
 * Windows, where Electron's own `userData` is the roaming profile; `userData`
 * elsewhere, and on Windows when LOCALAPPDATA is unset or not absolute.
 */
export function localDataDir(platform: NodeJS.Platform, env: Record<string, string | undefined>, userData: string): string {
  const local = env.LOCALAPPDATA;
  return platform === "win32" && local && win32.isAbsolute(local) ? win32.join(local, "n-dx Desktop") : userData;
}

export function bundledNdxName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "ndx.exe" : "ndx";
}

/** Where the packaged app keeps its `ndx`; null in a source checkout. */
export function bundledNdxPath({ isPackaged, resourcesPath, platform }: Pick<BundledNdxInput, "isPackaged" | "resourcesPath" | "platform">): string | null {
  if (!isPackaged) return null;
  // `resourcesPath` is `<app>.app/Contents/Resources` on macOS.
  return platform === "darwin" ? join(resourcesPath, "..", "MacOS", "ndx") : join(resourcesPath, "ndx", bundledNdxName(platform));
}

/** The per-user copy, named by app version so an update never overwrites one a hub is running. */
export function stagedNdxPath({ userData, appVersion, platform }: Pick<BundledNdxInput, "userData" | "appVersion" | "platform">): string {
  return join(userData, "ndx", appVersion, bundledNdxName(platform));
}

const sizeOf = async (path: string): Promise<number | null> => {
  try {
    return (await stat(path)).size;
  } catch {
    // Missing: there is nothing to compare.
    return null;
  }
};

/**
 * The `ndx` to run: on macOS the bundled one in place, on Windows the bundled
 * one copied first to the per-user place. Null when the app has none (a source
 * checkout, or a build made without it).
 */
export async function prepareBundledNdx(input: BundledNdxInput): Promise<string | null> {
  const bundled = bundledNdxPath(input);
  if (!bundled) return null;
  if (input.platform === "darwin") {
    // The per-user copies earlier versions ran. desktop.ts gets here only
    // when hub.pid names no live hub, so no hub is running one of them.
    await rm(join(input.userData, "ndx"), { recursive: true, force: true }).catch(() => undefined);
    return (await sizeOf(bundled)) === null ? null : bundled;
  }
  const size = await sizeOf(bundled);
  if (size === null) return null;

  const staged = stagedNdxPath(input);
  if ((await sizeOf(staged)) !== size) {
    const dir = join(staged, "..");
    await mkdir(dir, { recursive: true });
    const tmp = `${staged}.${process.pid}.tmp`;
    try {
      await copyFile(bundled, tmp, constants.COPYFILE_FICLONE);
      if (input.platform !== "win32") await chmod(tmp, 0o755);
      await rename(tmp, staged);
    } catch (err) {
      await rm(tmp, { force: true }).catch(() => undefined);
      // A second copy of the app may have put it there first, and its hub may be running it.
      if ((await sizeOf(staged)) !== size) throw err;
    }
  }
  await removeOtherCopies(join(input.userData, "ndx"), input.appVersion);
  return staged;
}

/** Copies left by earlier versions; one a running hub still holds stays until a later launch. */
async function removeOtherCopies(root: string, keep: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    // No copies yet.
    return;
  }
  for (const name of entries) {
    if (name === keep) continue;
    await rm(join(root, name), { recursive: true, force: true }).catch(() => undefined);
  }
}
