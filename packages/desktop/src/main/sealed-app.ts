/**
 * The packaged Mac app runs n-dx only from inside its own signed bundle.
 *
 * `Contents/MacOS/ndx` runs the runtime sealed at
 * `Contents/Resources/ndx-runtime/` (scripts/exe/launcher.cjs), so the code a
 * hub started by the app runs is code the app's signature covers. These are
 * the pure rules around that; desktop.ts applies them and hub-launch.ts runs
 * `codesign`.
 *
 * - Nothing but the app's own ndx: NDX_BIN, the saved "Choose ndx" path, PATH
 *   and the login shell are not looked at. A settings file any program can
 *   edit must not be able to undo the seal.
 * - Variables that make Node or the dynamic linker load other code are
 *   removed before that ndx starts ({@link sealedNdxEnv}).
 * - Before starting n-dx the app checks its own bundle with
 *   `codesign --verify --deep --strict`, and on a Developer ID build that the
 *   signer is the team recorded at packaging ({@link codesignVerifyArgs}).
 * - A hub run from the bundle breaks when the app moves, so none is started
 *   while the app is on a disk image, translocated, or outside an
 *   Applications folder ({@link appLocationProblem}).
 *
 * Source checkouts and Windows keep the usual lookup. A hub already running
 * from the user's own ndx is joined as before.
 */

import { dirname } from "node:path";

import type { SpawnEnv } from "./hub-launch.js";

/** Whether this copy is the sealed Mac app. */
export function isSealedMacApp({ isPackaged, platform }: { isPackaged: boolean; platform: NodeJS.Platform }): boolean {
  return isPackaged && platform === "darwin";
}

/**
 * Variables that make Node load or run other code, or write beside it:
 * preloads and flags, module lookup, an external REPL module, ICU data, the
 * compile cache and coverage output. Also the standalone ndx's own cache
 * override and `NDX_BIN`, which mean nothing to the sealed ndx. Every
 * `DYLD_*` variable is removed as well.
 */
export const NODE_LOADING_ENV = [
  "NODE_OPTIONS",
  "NODE_PATH",
  "NODE_REPL_EXTERNAL_MODULE",
  "NODE_ICU_DATA",
  "NODE_PRESERVE_SYMLINKS",
  "NODE_PRESERVE_SYMLINKS_MAIN",
  "NODE_COMPILE_CACHE",
  "NODE_V8_COVERAGE",
  "NDX_EXE_CACHE",
  "NDX_BIN",
] as const;

/** The environment for the sealed ndx: the app's, without {@link NODE_LOADING_ENV} and `DYLD_*`. */
export function sealedNdxEnv(env: SpawnEnv): SpawnEnv {
  const drop = new Set<string>(NODE_LOADING_ENV);
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.has(name.toUpperCase()) && !/^DYLD_/i.test(name)));
}

/** `<name>.app` from `process.resourcesPath` (`<name>.app/Contents/Resources`). */
export function appBundlePath(resourcesPath: string): string {
  return dirname(dirname(resourcesPath));
}

const TEAM_ID = /^[A-Z0-9]{10}$/;

/**
 * `codesign` arguments that check the whole bundle, nested code and sealed
 * resources included. With a team ID (a Developer ID build), the signer must
 * also be that team's Developer ID Application certificate, so a copy
 * re-signed by anyone else is refused.
 */
export function codesignVerifyArgs(app: string, teamId: string | null): string[] {
  if (teamId !== null && !TEAM_ID.test(teamId)) throw new Error(`not a team ID: ${teamId}`);
  const requirement =
    teamId === null
      ? []
      : ["-R", `=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${teamId}"`];
  return ["--verify", "--deep", "--strict", ...requirement, app];
}

/** The team the app's generated package.json records (scripts/package-mac-model.mjs); null on an ad-hoc build. */
export function recordedTeamId(manifest: unknown): string | null {
  const teamId = (manifest as { ndxDesktop?: { teamId?: unknown } } | null)?.ndxDesktop?.teamId;
  return typeof teamId === "string" && TEAM_ID.test(teamId) ? teamId : null;
}

export type AppLocationProblem = "disk-image" | "translocated" | "outside-applications";

/**
 * Why a hub must not be started from where the app is, or null. Gatekeeper
 * runs an app opened from Downloads from a random read-only path
 * (translocation) until it is moved.
 * @param inApplicationsFolder Electron's `app.isInApplicationsFolder()`
 */
export function appLocationProblem(appPath: string, inApplicationsFolder: boolean): AppLocationProblem | null {
  if (appPath.startsWith("/Volumes/")) return "disk-image";
  if (appPath.includes("/AppTranslocation/")) return "translocated";
  return inApplicationsFolder ? null : "outside-applications";
}

/**
 * The smoke test's way past the location rule, for a build run from
 * `release/<arch>/`: `NDX_DESKTOP_ALLOW_ANY_LOCATION=1`. A release-signed build
 * ignores it, so it cannot be used to weaken one a user installed.
 */
export const ANY_LOCATION_ENV = "NDX_DESKTOP_ALLOW_ANY_LOCATION";

export function anyLocationAllowed(env: SpawnEnv, releaseSigned: boolean): boolean {
  return !releaseSigned && env[ANY_LOCATION_ENV] === "1";
}
