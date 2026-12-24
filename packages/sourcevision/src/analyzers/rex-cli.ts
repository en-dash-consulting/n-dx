/**
 * The rex CLI that belongs to this sourcevision's install, and the one way
 * sourcevision runs it.
 *
 * Sourcevision reaches rex only by spawning its CLI (the two domain packages
 * never import each other). Spawning `rex` by bare name let PATH choose which
 * rex ran: another checkout's or a global install's, at another version, with
 * whatever that install does on start-up — its own update check included, so
 * a static run (`init --no-llm`, `analyze --fast`, `plan --no-llm`) could reach
 * the npm registry. Instead this module resolves rex's entry script and runs
 * it with the current Node, so no PATH lookup, shell or wrapper is involved.
 *
 * The launcher variables (`NDX_CLI_PATH`, then `N_DX_CLI_PATH`, the order
 * hench reads them in) are inherited by every descendant process, so the one a
 * run sees can name a *different* install: an `ndx` of one checkout that ran
 * a script which ran this sourcevision from another. A launcher is therefore
 * used only when it would load this very sourcevision (see
 * {@link isOwnLauncher}); otherwise it is ignored.
 *
 * PATH is never a fallback, and neither is module resolution from the scanned
 * project: when no rex of this install is found, {@link execRexCli} throws
 * {@link RexCliNotFoundError} rather than running a stranger's binary.
 * Core's `cli.js` and its `sourcevision` / `sv` bin (`bin/sourcevision.js`)
 * both set the launcher variables to core's `cli.js`, so every sourcevision
 * command of `@n-dx/core` reads the PRD, under pnpm too. `@n-dx/sourcevision`
 * installed without core has no launcher; under pnpm, whose store keeps rex
 * away from sourcevision, it therefore reads no PRD.
 */

import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** rex's CLI entry, relative to its package root and as a subpath export. */
const REX_CLI_SUBPATH = "dist/cli/index.js";
const REX_CLI_SPECIFIER = `@n-dx/rex/${REX_CLI_SUBPATH}`;
const SOURCEVISION_PACKAGE = "@n-dx/sourcevision";

/** What the collector reports when this install has no rex to run. */
export const REX_CLI_MISSING_MESSAGE =
  "No rex CLI in this install, so the PRD was not read. " +
  "Run sourcevision through ndx (for example `ndx sv pr-markdown .`) to include PRD work.";

/** Thrown by {@link execRexCli} when no rex of this install is found. */
export class RexCliNotFoundError extends Error {
  constructor() {
    super(REX_CLI_MISSING_MESSAGE);
    this.name = "RexCliNotFoundError";
  }
}

/** Injection points for {@link resolveRexCli}; the defaults are the real ones. */
export interface RexCliLookup {
  /** URL of a module inside this sourcevision package. */
  moduleUrl?: string;
  /** Environment to read `NDX_CLI_PATH` / `N_DX_CLI_PATH` from. */
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  /** `realpath`, or the input unchanged when it cannot be resolved. */
  realpath?: (path: string) => string;
  /** Module resolution of `specifier` as seen from the file at `from`. */
  resolveFrom?: (from: string, specifier: string) => string | null;
  /** Root of package `name` as module resolution finds it from the file at `from`. */
  packageRootFrom?: (from: string, name: string) => string | null;
  /** Platform whose path rules compare launcher roots; defaults to `process.platform`. */
  platform?: NodeJS.Platform;
}

function defaultResolveFrom(from: string, specifier: string): string | null {
  try {
    return createRequire(from).resolve(specifier);
  } catch {
    // Not resolvable from there: the candidate is skipped.
    return null;
  }
}

/**
 * Node's package lookup for `name` from `from`: the first directory on its
 * `node_modules` search path that holds `<name>/package.json`.
 *
 * Not `require.resolve("<name>/package.json")`: sourcevision's `exports` do not
 * list `./package.json`, so that throws `ERR_PACKAGE_PATH_NOT_EXPORTED` for
 * every install. The search path is the one `require` itself walks.
 */
function defaultPackageRootFrom(from: string, name: string): string | null {
  const paths = createRequire(from).resolve.paths(name) ?? [];
  for (const dir of paths) {
    const root = join(dir, name);
    if (existsSync(join(root, "package.json"))) return root;
  }
  return null;
}

function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    // Missing path: compared as given, so it cannot match a real one.
    return path;
  }
}

/**
 * Do two resolved paths name the same file? Windows paths are case-insensitive
 * and `realpathSync` keeps the input's drive-letter case there (`c:` from one
 * caller, `C:` from another), so they compare without case on win32 and
 * exactly elsewhere.
 */
function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Would the launcher at `cliPath` load this sourcevision? True when module
 * resolution of `@n-dx/sourcevision` from it, after realpath, is this
 * package's own root. Holds for the monorepo (a workspace symlink), a flat npm
 * install and pnpm's store; fails for another install's `ndx`. Mirrors
 * hench's `resolveLauncherCli`, which hench owns and this package cannot import.
 */
function isOwnLauncher(
  cliPath: string,
  ownRoot: string,
  realpath: (path: string) => string,
  packageRootFrom: (from: string, name: string) => string | null,
  platform: NodeJS.Platform,
): boolean {
  const reached = packageRootFrom(cliPath, SOURCEVISION_PACKAGE);
  return reached !== null && samePath(realpath(reached), realpath(ownRoot), platform);
}

/**
 * Absolute path of the rex CLI script that belongs to this install, or null.
 *
 * The launcher is the first of `NDX_CLI_PATH` and `N_DX_CLI_PATH` (which
 * core's `cli.js` exports for its children) that exists and would load this
 * sourcevision, so a foreign `NDX_CLI_PATH` does not hide a valid
 * `N_DX_CLI_PATH`. Candidates, first existing wins:
 * 1. `@n-dx/rex` as module resolution finds it from that launcher: core's own
 *    dependency. It goes first because an npm install can hoist a project's
 *    direct `@n-dx/rex` of another version beside sourcevision and nest
 *    core's own one under `@n-dx/core/node_modules`; it also covers pnpm,
 *    where sourcevision sits in the store with only its own dependencies.
 * 2. rex beside this package — `packages/rex` in the monorepo, or
 *    `node_modules/@n-dx/rex` in a flat install.
 * 3. rex beside the launcher's package — the monorepo's `packages/rex` when
 *    its workspace link is missing.
 *
 * Module resolution of `@n-dx/rex` from this package is deliberately not a
 * candidate: sourcevision does not depend on rex, so whatever it found would
 * be hoisted there by someone else.
 */
export function resolveRexCli(lookup: RexCliLookup = {}): string | null {
  const moduleUrl = lookup.moduleUrl ?? import.meta.url;
  const env = lookup.env ?? process.env;
  const exists = lookup.exists ?? existsSync;
  const realpath = lookup.realpath ?? realpathOrSelf;
  const resolveFrom = lookup.resolveFrom ?? defaultResolveFrom;
  const packageRootFrom = lookup.packageRootFrom ?? defaultPackageRootFrom;
  const platform = lookup.platform ?? process.platform;

  const modulePath = fileURLToPath(moduleUrl);
  // This file is <package>/{src,dist}/analyzers/rex-cli.*, so the package
  // root is two directories up and its siblings three.
  const ownRoot = dirname(dirname(dirname(modulePath)));
  // No identity check, by decision: this is the @n-dx/rex that this install's
  // own dependency tree placed next to sourcevision, not one found through a
  // caller's module resolution or environment.
  const sibling = join(dirname(ownRoot), "rex", REX_CLI_SUBPATH);
  let candidates: (string | null)[] = [sibling];

  for (const rawLauncher of [env.NDX_CLI_PATH, env.N_DX_CLI_PATH]) {
    if (!rawLauncher || !exists(rawLauncher)) continue;
    const launcher = realpath(rawLauncher);
    if (!isOwnLauncher(launcher, ownRoot, realpath, packageRootFrom, platform)) continue;
    candidates = [
      resolveFrom(launcher, REX_CLI_SPECIFIER),
      sibling,
      join(dirname(launcher), "..", "rex", REX_CLI_SUBPATH),
    ];
    break;
  }
  return candidates.find((path): path is string => path !== null && exists(path)) ?? null;
}

/**
 * Run this install's rex with `args` and return its stdout.
 *
 * Throws {@link RexCliNotFoundError} when no rex of this install exists, or as
 * `execFileSync` does when the child fails.
 */
export function execRexCli(
  args: string[],
  options: Omit<ExecFileSyncOptionsWithStringEncoding, "encoding">,
  lookup?: RexCliLookup,
): string {
  const script = resolveRexCli(lookup);
  if (!script) throw new RexCliNotFoundError();
  return execFileSync(process.execPath, [script, ...args], {
    windowsHide: true,
    ...options,
    encoding: "utf-8",
    shell: false,
  });
}
