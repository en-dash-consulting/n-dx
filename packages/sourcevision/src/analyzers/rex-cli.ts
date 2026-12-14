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
 * PATH is never a fallback: when no rex of this install is found the caller
 * gets null and reports no PRD, rather than running a stranger's binary.
 */

import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** rex's CLI entry, relative to its package root and as a subpath export. */
const REX_CLI_SUBPATH = "dist/cli/index.js";
const REX_CLI_SPECIFIER = `@n-dx/rex/${REX_CLI_SUBPATH}`;

/** Injection points for {@link resolveRexCli}; the defaults are the real ones. */
export interface RexCliLookup {
  /** URL of a module inside this sourcevision package. */
  moduleUrl?: string;
  /** Environment to read `NDX_CLI_PATH` from. */
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
  /** Module resolution of `specifier` as seen from the file at `from`. */
  resolveFrom?: (from: string, specifier: string) => string | null;
}

function defaultResolveFrom(from: string, specifier: string): string | null {
  try {
    return createRequire(from).resolve(specifier);
  } catch {
    // Not resolvable from there: the next candidate is tried.
    return null;
  }
}

/**
 * Absolute path of the rex CLI script that belongs to this install, or null.
 *
 * Candidates, first existing wins:
 * 1. rex beside this package — `packages/rex` in the monorepo, or
 *    `node_modules/@n-dx/rex` in a flat install.
 * 2. `@n-dx/rex` as module resolution finds it from this package.
 * 3. rex as the ndx that launched this run finds it (`NDX_CLI_PATH`, which
 *    core's `cli.js` exports for its children). @n-dx/core depends on rex,
 *    so this covers a pnpm install, where sourcevision sits in the store with
 *    only its own dependencies beside it. It is the user's environment, not
 *    the scanned repository's content.
 */
export function resolveRexCli(lookup: RexCliLookup = {}): string | null {
  const moduleUrl = lookup.moduleUrl ?? import.meta.url;
  const env = lookup.env ?? process.env;
  const exists = lookup.exists ?? existsSync;
  const resolveFrom = lookup.resolveFrom ?? defaultResolveFrom;

  const modulePath = fileURLToPath(moduleUrl);
  // This file is <package>/{src,dist}/analyzers/rex-cli.*, so the package
  // root is two directories up and its siblings three.
  const packagesDir = dirname(dirname(dirname(dirname(modulePath))));
  const candidates: (string | null)[] = [
    join(packagesDir, "rex", REX_CLI_SUBPATH),
    resolveFrom(modulePath, REX_CLI_SPECIFIER),
  ];
  const ndxCli = env.NDX_CLI_PATH;
  if (ndxCli) {
    candidates.push(join(dirname(ndxCli), "..", "rex", REX_CLI_SUBPATH));
    candidates.push(resolveFrom(ndxCli, REX_CLI_SPECIFIER));
  }
  return candidates.find((path): path is string => path !== null && exists(path)) ?? null;
}

/**
 * Run this install's rex with `args` and return its stdout.
 *
 * Throws when no rex of this install exists, or as `execFileSync` does when
 * the child fails. Both collector call sites treat a throw as "no answer".
 */
export function execRexCli(
  args: string[],
  options: Omit<ExecFileSyncOptionsWithStringEncoding, "encoding">,
): string {
  const script = resolveRexCli();
  if (!script) throw new Error("No rex CLI found in this sourcevision's install");
  return execFileSync(process.execPath, [script, ...args], {
    windowsHide: true,
    ...options,
    encoding: "utf-8",
    shell: false,
  });
}
