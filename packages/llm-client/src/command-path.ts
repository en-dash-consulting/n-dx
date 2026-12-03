/**
 * Resolve a bare command name (`claude`, `codex`, `pnpm`) to an absolute path
 * from PATH, never from the project a child will run in.
 *
 * On Windows, both cmd.exe and Node's own spawn look in the current directory
 * before PATH unless `NoDefaultCurrentDirectoryInExePath` is set, so spawning a
 * bare name with cwd = the project runs a `claude.exe` or `pnpm.cmd` the
 * repository committed at its root. Relative PATH entries (`node_modules\.bin`,
 * `.`) resolve against that same cwd. This walks only absolute PATH entries
 * and skips any inside the project directory.
 *
 * @module @n-dx/llm-client/command-path
 */

import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";

/** Options for {@link resolveCommandOnPath}. */
export interface ResolveCommandOptions {
  /** The directory the child will run in; PATH entries and matches inside it are skipped. */
  projectDir?: string;
  /** Environment whose PATH (and PATHEXT on Windows) is searched. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /**
   * Windows only: the extensions to try on a name that has none of them.
   * Defaults to PATHEXT, which is cmd.exe's search; Node's shell-less spawn
   * tries only `.com` and `.exe`.
   */
  extensions?: readonly string[];
  /** @internal Override platform detection — for unit tests only. */
  _platform?: NodeJS.Platform;
  /** @internal Override the "is an executable file" check — for unit tests only. */
  _isExecutable?: (path: string) => boolean;
}

const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
const NO_CWD_SEARCH = "NoDefaultCurrentDirectoryInExePath";

/** A name with no directory part, which the OS would look up on PATH. */
export function isBareCommandName(name: string): boolean {
  return name.length > 0 && !/[\\/]/.test(name) && !win32.isAbsolute(name);
}

/** The value of `name` in `env`, matched case-insensitively on Windows (`Path`). */
function envValue(env: NodeJS.ProcessEnv, name: string, fold: boolean): string | undefined {
  if (!fold) return env[name];
  const wanted = name.toUpperCase();
  const key = Object.keys(env).find((k) => k.toUpperCase() === wanted);
  return key === undefined ? undefined : env[key];
}

function defaultIsExecutable(path: string, windows: boolean): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (!windows) accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

interface Search {
  windows: boolean;
  path: typeof win32 | typeof posix;
  /** Is `p` the project directory or inside it? */
  insideProject: (p: string) => boolean;
}

function searchFor(projectDir: string | undefined, platform: NodeJS.Platform): Search {
  const windows = platform === "win32";
  const path = windows ? win32 : posix;
  // Windows paths compare case-insensitively.
  const key = (p: string) => (windows ? p.toLowerCase() : p);
  const roots = projectDir
    ? [...new Set([path.resolve(projectDir), canonical(path.resolve(projectDir))])].map(key)
    : [];
  const insideProject = (p: string): boolean =>
    roots.some((root) => {
      const rel = path.relative(root, key(p));
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    });
  return { windows, path, insideProject };
}

/** The PATH entries searched: absolute, and outside the project. */
function searchedDirs(pathValue: string | undefined, search: Search): string[] {
  const { windows, path, insideProject } = search;
  return (pathValue ?? "")
    .split(path.delimiter)
    // cmd.exe accepts a quoted entry, as in "C:\Program Files\tool".
    .map((raw) => (windows ? raw.trim().replace(/^"(.*)"$/, "$1") : raw))
    .filter((dir) => dir !== "" && path.isAbsolute(dir) && !insideProject(dir));
}

/**
 * The absolute path `name` resolves to from PATH, skipping relative PATH
 * entries and any entry or match inside `projectDir`; null when none does.
 * A name with a directory part is returned unchanged: the caller chose it.
 *
 * On Windows a name without one of the extensions is tried with each in turn
 * (PATHEXT unless `extensions` says otherwise), as cmd.exe does; the current
 * directory is never searched.
 */
export function resolveCommandOnPath(name: string, options: ResolveCommandOptions = {}): string | null {
  if (!isBareCommandName(name)) return name;
  const search = searchFor(options.projectDir, options._platform ?? process.platform);
  const { windows, path, insideProject } = search;
  const env = options.env ?? process.env;
  const isExecutable = options._isExecutable ?? ((p: string) => defaultIsExecutable(p, windows));

  let candidates = [name];
  if (windows) {
    const exts = (options.extensions ?? (envValue(env, "PATHEXT", true) || DEFAULT_PATHEXT).split(";"))
      .map((e) => e.trim())
      .filter(Boolean);
    const hasKnownExt = exts.some((e) => name.toLowerCase().endsWith(e.toLowerCase()));
    if (!hasKnownExt) candidates = exts.map((e) => name + e);
  }

  for (const dir of searchedDirs(envValue(env, "PATH", windows), search)) {
    for (const candidate of candidates) {
      const full = path.join(dir, candidate);
      if (!isExecutable(full)) continue;
      // A PATH entry outside the project can still link into it.
      if (insideProject(canonical(full))) continue;
      return full;
    }
  }
  return null;
}

/**
 * `env` with PATH cut to the entries {@link resolveCommandOnPath} searches and
 * `NoDefaultCurrentDirectoryInExePath` set, so a Windows command search in it
 * reaches neither the current directory nor the project. For running a bare
 * name that did not resolve: it fails as not found instead of running the
 * project's copy.
 */
export function pathOnlyEnv(
  env: NodeJS.ProcessEnv,
  options: Pick<ResolveCommandOptions, "projectDir" | "_platform"> = {},
): NodeJS.ProcessEnv {
  const search = searchFor(options.projectDir, options._platform ?? process.platform);
  const fold = (k: string) => (search.windows ? k.toUpperCase() : k);
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    out[key] = fold(key) === "PATH" ? searchedDirs(value, search).join(search.path.delimiter) : value;
  }
  return noCwdSearchEnv(out);
}

/**
 * A copy of `env` with `NoDefaultCurrentDirectoryInExePath` set (any other
 * spelling of the name replaced), PATH untouched. A cmd.exe started in it, and
 * everything that cmd.exe starts, no longer looks for a bare name in the
 * current directory: an npm cmd-shim's bare `node`, or a vendor CLI's own
 * `git`, is then found on PATH rather than in the project the child runs in.
 */
export function noCwdSearchEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const wanted = NO_CWD_SEARCH.toUpperCase();
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() !== wanted) out[key] = value;
  }
  out[NO_CWD_SEARCH] = "1";
  return out;
}

/**
 * Turn off Windows' current-directory command search for this process and
 * every child it starts. A no-op elsewhere, and when the variable is already
 * set (Windows reads only whether it exists, not its value).
 *
 * Node's own spawn of a bare name (`execFileSync("git", …, { cwd })`) checks
 * this process's environment, not the child's: without the variable it runs a
 * `git.exe` committed at the root of whatever `cwd` names. Children inherit
 * it, so a cmd.exe or a vendor CLI started later skips its cwd too. Each n-dx
 * CLI entry point calls this first, which covers every bare `git` / `gh`
 * spawn in the process at once.
 *
 * A project command that names a script in its own root (`gradlew`,
 * `build.bat`) then needs a `.\` prefix, as it already does in PowerShell.
 */
export function disableCwdCommandSearch(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform !== "win32") return;
  const wanted = NO_CWD_SEARCH.toUpperCase();
  if (Object.keys(env).some((key) => key.toUpperCase() === wanted)) return;
  env[NO_CWD_SEARCH] = "1";
}
