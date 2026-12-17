/**
 * Find the installed `ndx` and the Node it runs under, without a terminal.
 *
 * An app opened from Finder gets launchd's PATH (`/usr/bin:/bin:/usr/sbin:/sbin`),
 * not the shell's, so `ndx` from nvm, Homebrew or pnpm is not on it. Lookup
 * order: `NDX_BIN`, the user's saved choice, the `ndx` built into a packaged
 * app (src/main/bundled-ndx.ts), PATH, then the PATH the user's login shell
 * sets up (read once, bounded by a timeout, and used only as a list of
 * directories to look in).
 *
 * The built-in `ndx` has Node.js inside it, so no `node` is looked for. It
 * still gets the login shell's PATH (on macOS and Linux), because the hub it
 * starts runs git and the agent CLIs the user installed.
 *
 * The `ndx` script starts with `#!/usr/bin/env node`, so it runs under the
 * first `node` on the PATH it is given: its own directory first (nvm and
 * Homebrew install both side by side), then PATH, then the login shell's.
 * {@link LocatedNdx.spawnPath} is that PATH, for `ndx start` too.
 *
 * Every candidate is the user's own configuration or install; nothing from a
 * repository chooses which binary runs.
 *
 * The packaged Mac app is sealed (src/main/sealed-app.ts): it uses only its
 * own `ndx` and looks at nothing else, since a setting any program can change
 * would undo the seal. The login shell's PATH is still read for what the hub
 * runs, never to find `ndx`.
 */

import { accessSync, constants, statSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";

import { NDX_SOURCE_LABELS, type NdxProbe, type NdxSource } from "../shared/setup-model.js";
import { readLoginShellPath, runBounded, type SpawnEnv } from "./hub-launch.js";

export interface LocateNdxDeps {
  /** The app's own environment (`NDX_BIN`, `PATH`, the rest passed on to children). */
  env: SpawnEnv;
  /** The path the user chose with "Choose ndx…", or null. */
  saved: string | null;
  /** The packaged app's own `ndx` (prepared by bundled-ndx.ts), or null. */
  bundled?: string | null;
  /**
   * The sealed Mac app (sealed-app.ts): only {@link bundled} is used, and
   * NDX_BIN, the saved choice, PATH and the login shell are not looked at.
   */
  sealed?: boolean;
  isExecutable(path: string): boolean;
  /** The login shell's PATH, or null when it could not be read in time. */
  loginShellPath(): Promise<string | null>;
  /** Stdout of `file args` when it exits 0 within the timeout (the probe timeout unless given); null otherwise. */
  run(file: string, args: string[], env: SpawnEnv, timeoutMs?: number): Promise<string | null>;
}

export interface LocatedNdx {
  probe: NdxProbe;
  /** The PATH to spawn `ndx` with; null when `ndx` was not found. */
  spawnPath: string | null;
}

export function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    // Missing, unreadable or not executable: not a usable binary.
    return false;
  }
}

/** The user's login shell: their account's, else `$SHELL`, else zsh (macOS's default). Absolute paths only. */
export function loginShell(env: SpawnEnv): string {
  let account: string | null = null;
  try {
    account = userInfo().shell;
  } catch {
    // No passwd entry for this uid: fall back to $SHELL.
    account = null;
  }
  for (const shell of [account, env.SHELL]) {
    if (shell && isAbsolute(shell)) return shell;
  }
  return "/bin/zsh";
}

export function defaultLocateDeps(env: SpawnEnv, saved: string | null, bundled: string | null = null, sealed = false): LocateNdxDeps {
  return {
    env,
    saved,
    bundled,
    sealed,
    isExecutable: isExecutableFile,
    // Windows has no login shell: an app there gets the user's whole PATH already.
    loginShellPath: async () => (process.platform === "win32" ? null : readLoginShellPath(loginShell(env), { env: { ...env, TERM: "dumb" } })),
    run: (file, args, childEnv, timeoutMs) => runBounded(file, args, { env: childEnv, ...(timeoutMs !== undefined && { timeoutMs }) }),
  };
}

/** PATH's absolute entries, in order, without duplicates. */
export function pathDirs(...paths: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  for (const path of paths) {
    for (const dir of (path ?? "").split(delimiter)) {
      if (isAbsolute(dir)) seen.add(dir);
    }
  }
  return [...seen];
}

export function findOnPath(name: string, dirs: readonly string[], isExecutable: (path: string) => boolean): string | null {
  for (const dir of dirs) {
    const candidate = join(dir, name);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

/**
 * The built-in `ndx` unpacks its runtime (Node.js and n-dx, about 85 MB) into
 * a per-user cache the first time it runs, which takes far longer than the
 * probe timeout; later runs answer at once.
 */
export const BUNDLED_FIRST_RUN_TIMEOUT_MS = 120_000;

export async function locateNdx(deps: LocateNdxDeps): Promise<LocatedNdx> {
  const ownDirs = pathDirs(deps.env.PATH);
  let loginDirs: string[] | null = null;
  const login = async (): Promise<string[]> => (loginDirs ??= pathDirs(await deps.loginShellPath()));

  let ndx: { path: string; source: NdxSource } | null = null;
  let problem: string | null = null;

  const explicit = deps.env.NDX_BIN;
  if (deps.sealed) {
    if (deps.bundled && deps.isExecutable(deps.bundled)) ndx = { path: deps.bundled, source: "bundled" };
    else problem = "The n-dx built into this app is missing.";
  } else if (explicit) {
    // A bare name is looked up like `ndx`; anything else must be an absolute path.
    const path = !explicit.includes("/")
      ? (findOnPath(explicit, ownDirs, deps.isExecutable) ?? findOnPath(explicit, await login(), deps.isExecutable))
      : isAbsolute(explicit) && deps.isExecutable(explicit)
        ? explicit
        : null;
    if (path) ndx = { path, source: "NDX_BIN" };
    else problem = `NDX_BIN is set to "${explicit}", which is not an executable file.`;
  } else {
    if (deps.saved) {
      if (deps.isExecutable(deps.saved)) ndx = { path: deps.saved, source: "saved" };
      else problem = `The ndx you chose, ${deps.saved}, is no longer an executable file.`;
    }
    if (!ndx && deps.bundled && deps.isExecutable(deps.bundled)) {
      // The user's choice above failing is still worth saying; the app carries on with its own.
      ndx = { path: deps.bundled, source: "bundled" };
    }
    if (!ndx) {
      const onPath = findOnPath("ndx", ownDirs, deps.isExecutable);
      const found = onPath ? { path: onPath, source: "PATH" as const } : null;
      const fromLogin = found ? null : findOnPath("ndx", await login(), deps.isExecutable);
      ndx = found ?? (fromLogin ? { path: fromLogin, source: "login-shell" } : null);
      if (ndx) problem = null;
    }
  }

  if (deps.sealed && !ndx) return { probe: { ndx: null, problem, node: null, ndxVersion: null }, spawnPath: null };
  if (ndx?.source === "bundled") {
    // Node.js is built in. PATH is for what the hub runs: git, the agent CLIs.
    const spawnPath = pathDirs(dirname(ndx.path), ownDirs.join(delimiter), (await login()).join(delimiter)).join(delimiter);
    const ndxVersion = await deps.run(ndx.path, ["--version"], { ...deps.env, PATH: spawnPath }, BUNDLED_FIRST_RUN_TIMEOUT_MS);
    console.log(`n-dx desktop: using ndx at ${ndx.path} (from ${NDX_SOURCE_LABELS[ndx.source]})`);
    return { probe: { ndx, problem, node: null, ndxVersion: ndxVersion?.trim() || null }, spawnPath };
  }

  // Where `/usr/bin/env node` looks once ndx runs: ndx's own directory, then PATH, then the login shell's.
  const nodeDirs = pathDirs(ndx ? dirname(ndx.path) : null, ownDirs.join(delimiter));
  let nodePath = findOnPath("node", nodeDirs, deps.isExecutable);
  let spawnDirs = nodeDirs;
  if (!nodePath) {
    spawnDirs = pathDirs(nodeDirs.join(delimiter), (await login()).join(delimiter));
    nodePath = findOnPath("node", spawnDirs, deps.isExecutable);
  }
  // node's directory goes first: it is the one the script must find.
  const spawnPath = pathDirs(nodePath ? dirname(nodePath) : null, spawnDirs.join(delimiter)).join(delimiter);
  const childEnv: SpawnEnv = { ...deps.env, PATH: spawnPath };

  const nodeVersion = nodePath ? await deps.run(nodePath, ["--version"], childEnv) : null;
  const ndxVersion = ndx && nodeVersion !== null ? await deps.run(ndx.path, ["--version"], childEnv) : null;

  if (ndx) console.log(`n-dx desktop: using ndx at ${ndx.path} (from ${NDX_SOURCE_LABELS[ndx.source]})`);
  return {
    probe: {
      ndx,
      problem,
      node: nodePath ? { path: nodePath, version: nodeVersion?.trim() || null } : null,
      ndxVersion: ndxVersion?.trim() || null,
    },
    spawnPath: ndx ? spawnPath : null,
  };
}
