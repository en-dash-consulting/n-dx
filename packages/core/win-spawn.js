/**
 * Windows-safe CLI spawn helpers for the orchestration tier.
 *
 * This module centralises the cmd.exe verbatim recipe so it can be shared by
 * config.js, pair-programming.js, and any future orchestration-tier script that
 * needs to spawn vendor CLIs on Windows. The orchestration tier must NOT import
 * @n-dx/llm-client (spawn-only rule enforced by domain-isolation.test.js), so
 * the quoteWindowsToken / buildWindowsCliCommandLine twin lives here instead.
 *
 * TWIN: quoteWindowsToken and buildWindowsCliCommandLine are intentionally
 * duplicated from packages/llm-client/src/exec.ts, and resolveCommandOnPath,
 * pathOnlyEnv and noCwdSearchEnv from packages/llm-client/src/command-path.ts.
 * Any change here MUST be mirrored there — the cross-package parity test
 * tests/unit/windows-quoting-parity.test.js fails if the two diverge.
 */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import { logCliInvocation } from "./cli-log.js";

/**
 * Quote a single token for a Windows cmd.exe verbatim command line.
 *
 * TWIN: same logic as quoteWindowsToken in packages/llm-client/src/exec.ts.
 * See that file for the full rule rationale. Summary:
 * - Every token is quoted unconditionally.
 * - Embedded double quotes are doubled (`"` → `""`).
 * - Backslash runs immediately before a quote are doubled (ArgvQuote rule).
 * - Empty token becomes `""`.
 *
 * LIMITATION: %VAR% expansion is performed by cmd.exe inside quotes and cannot
 * be prevented at the quoting layer.
 *
 * Exported for the cross-package parity test.
 */
export function quoteWindowsToken(token) {
  let result = '"';
  let i = 0;
  const n = token.length;
  while (i < n) {
    let slashes = 0;
    while (i < n && token[i] === "\\") {
      slashes++;
      i++;
    }
    if (i === n) {
      result += "\\".repeat(slashes * 2);
    } else if (token[i] === '"') {
      result += "\\".repeat(slashes * 2) + '""';
      i++;
    } else {
      result += "\\".repeat(slashes) + token[i];
      i++;
    }
  }
  return result + '"';
}

/**
 * A binary token that is a plain bare command name — no spaces, quotes, path
 * separators, or cmd.exe metacharacters, so it needs no quoting.
 *
 * TWIN: same logic as WINDOWS_BARE_BINARY_RE in packages/llm-client/src/exec.ts.
 */
const WINDOWS_BARE_BINARY_RE = /^[A-Za-z0-9_.+-]+$/;

/**
 * Build a Windows cmd.exe verbatim command line from a binary path and args.
 * TWIN: same logic as buildWindowsCliCommandLine in packages/llm-client/src/exec.ts.
 * Exported for the cross-package parity test.
 *
 * Args are always quoted; a bare command name is left UNQUOTED so cmd.exe still
 * applies PATHEXT resolution. Quoting the command name makes cmd match an exact
 * filename on PATH, which picks the extensionless POSIX script that pnpm/npm
 * global installs place beside the `.CMD` shim and fails with
 * `The system cannot find the path specified.` See the canonical copy in
 * exec.ts for the full rationale.
 *
 * LIMITATION: an unquoted bare name that collides with a cmd.exe internal
 * command (`echo`, `dir`, `set`, …) resolves to the builtin, not a file on PATH.
 * No CLI spawned here collides; pass an absolute path if one ever does.
 */
export function buildWindowsCliCommandLine(binary, args) {
  const head = WINDOWS_BARE_BINARY_RE.test(binary) ? binary : quoteWindowsToken(binary);
  return [head, ...args.map(quoteWindowsToken)].join(" ");
}

/**
 * A cmd.exe variable reference: `%NAME%`, or `%NAME:~start,len%` and
 * `%NAME:old=new%` with a modifier after the first `:`. The name is what
 * precedes that colon; a modifier never changes which variable is read.
 * TWIN: same as WINDOWS_VAR_REF in packages/llm-client/src/exec.ts.
 */
const WINDOWS_VAR_REF = /%([^%\r\n]+)%/g;

/**
 * Names cmd.exe computes on the spot rather than reads from the environment,
 * so no `env` lists them and an environment lookup alone never refuses them.
 * Lower-case here; the lookup is case-insensitive, as cmd.exe's is.
 * `%CMDCMDLINE%` is the dangerous one: its last character is the closing
 * quote of the command line cmd.exe is running, so `%CMDCMDLINE:~-1%`
 * smuggles a `"` past quoting and ends the argument. `%__APPDIR__%` and
 * `%__CD__%` end in a backslash, which escapes the closing quote instead.
 * TWIN: same as CMD_DYNAMIC_VARIABLES in packages/llm-client/src/exec.ts.
 */
const CMD_DYNAMIC_VARIABLES = new Set([
  "cd",
  "date",
  "time",
  "random",
  "errorlevel",
  "cmdextversion",
  "cmdcmdline",
  "highestnumanodenumber",
  // Undocumented pseudo-variables: the cmd.exe binary's directory and the
  // current directory with a trailing backslash. Neither is listed by `set`.
  "__appdir__",
  "__cd__",
]);

/** Windows environment names are case-insensitive; `process.env` is not. */
function envHasName(env, name) {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === wanted) return env[key] !== undefined;
  }
  return false;
}

/**
 * True when cmd.exe would rewrite the `%…%` reference whose inside is
 * `reference`; false when it would leave it literal. The name is read up to
 * the first `:`, so a modifier cannot hide it. A name starting with `=` is one
 * of cmd.exe's hidden per-drive (`%=C:%`) or exit-code (`%=ExitCode%`)
 * variables, resolvable without being in `env`.
 * TWIN: same as cmdWouldExpand in packages/llm-client/src/exec.ts.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string} reference
 */
function cmdWouldExpand(env, reference) {
  const name = reference.split(":")[0];
  if (name === "") return false;
  return name.startsWith("=") || CMD_DYNAMIC_VARIABLES.has(name.toLowerCase()) || envHasName(env, name);
}

/**
 * Refuse a command line whose tokens cmd.exe would rewrite before running it.
 *
 * TWIN: same logic as assertNoWindowsEnvExpansion in
 * packages/llm-client/src/exec.ts — see that copy for the full rationale.
 * Exported for the cross-package parity test.
 *
 * Quoting neutralises every cmd.exe metacharacter except `%VAR%`, which is
 * expanded *inside* double quotes; a value holding a quote then ends the
 * argument and an `&` after it starts a second command. cmd.exe has no escape
 * for `%` outside a batch file, so the only sound answer is to refuse. The
 * check is narrow: cmd.exe expands only a name it can resolve, so a path that
 * merely contains `%` still spawns. A line break is refused too: cmd.exe reads
 * a command line only up to the first one and silently drops the rest.
 *
 * @param {readonly string[]} tokens
 * @param {NodeJS.ProcessEnv} env
 */
export function assertNoWindowsEnvExpansion(tokens, env) {
  for (const token of tokens) {
    if (/[\r\n]/.test(token)) {
      throw new Error(
        `Refusing to spawn: ${JSON.stringify(token)} contains a line break. cmd.exe reads a command line ` +
          `only up to the first line break, so the rest of this command would be silently dropped.`,
      );
    }
    for (const match of token.matchAll(WINDOWS_VAR_REF)) {
      const reference = match[1];
      if (!cmdWouldExpand(env, reference)) continue;
      throw new Error(
        `Refusing to spawn: ${JSON.stringify(token)} contains %${reference}%, which cmd.exe would expand ` +
          `into the command line before running it. An expanded value containing a quote can end the ` +
          `argument and start another command, and quoting cannot prevent it.`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// PATH-only command lookup
// TWIN: packages/llm-client/src/command-path.ts — see that file for the full
// rationale. On Windows cmd.exe and Node's own spawn look in the current
// directory before PATH, so a bare `claude` spawned with cwd = the project ran
// a `claude.exe` the repository committed at its root.
// ---------------------------------------------------------------------------

const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
const NO_CWD_SEARCH = "NoDefaultCurrentDirectoryInExePath";

/** A name with no directory part, which the OS would look up on PATH. TWIN: isBareCommandName. */
export function isBareCommandName(name) {
  return name.length > 0 && !/[\\/]/.test(name) && !win32.isAbsolute(name);
}

function envValue(env, name, fold) {
  if (!fold) return env[name];
  const wanted = name.toUpperCase();
  const key = Object.keys(env).find((k) => k.toUpperCase() === wanted);
  return key === undefined ? undefined : env[key];
}

function defaultIsExecutable(path, windows) {
  try {
    if (!statSync(path).isFile()) return false;
    if (!windows) accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function canonical(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function searchFor(projectDir, platform) {
  const windows = platform === "win32";
  const path = windows ? win32 : posix;
  const key = (p) => (windows ? p.toLowerCase() : p);
  const roots = projectDir
    ? [...new Set([path.resolve(projectDir), canonical(path.resolve(projectDir))])].map(key)
    : [];
  const insideProject = (p) =>
    roots.some((root) => {
      const rel = path.relative(root, key(p));
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    });
  return { windows, path, insideProject };
}

function searchedDirs(pathValue, search) {
  const { windows, path, insideProject } = search;
  return (pathValue ?? "")
    .split(path.delimiter)
    .map((raw) => (windows ? raw.trim().replace(/^"(.*)"$/, "$1") : raw))
    .filter((dir) => dir !== "" && path.isAbsolute(dir) && !insideProject(dir));
}

/**
 * The absolute path `name` resolves to from PATH, skipping relative PATH
 * entries and any entry or match inside `projectDir`; null when none does. A
 * name with a directory part is returned unchanged.
 * TWIN: resolveCommandOnPath in packages/llm-client/src/command-path.ts.
 *
 * @param {string} name
 * @param {{ projectDir?: string, env?: NodeJS.ProcessEnv, extensions?: readonly string[], _platform?: NodeJS.Platform, _isExecutable?: (path: string) => boolean }} [options]
 * @returns {string | null}
 */
export function resolveCommandOnPath(name, options = {}) {
  if (!isBareCommandName(name)) return name;
  const search = searchFor(options.projectDir, options._platform ?? process.platform);
  const { windows, path, insideProject } = search;
  const env = options.env ?? process.env;
  const isExecutable = options._isExecutable ?? ((p) => defaultIsExecutable(p, windows));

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
      if (insideProject(canonical(full))) continue;
      return full;
    }
  }
  return null;
}

/**
 * `env` with PATH cut to the entries {@link resolveCommandOnPath} searches and
 * `NoDefaultCurrentDirectoryInExePath` set. TWIN: pathOnlyEnv.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {{ projectDir?: string, _platform?: NodeJS.Platform }} [options]
 */
export function pathOnlyEnv(env, options = {}) {
  const search = searchFor(options.projectDir, options._platform ?? process.platform);
  const fold = (k) => (search.windows ? k.toUpperCase() : k);
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    out[key] = fold(key) === "PATH" ? searchedDirs(value, search).join(search.path.delimiter) : value;
  }
  return noCwdSearchEnv(out);
}

/**
 * A copy of `env` with `NoDefaultCurrentDirectoryInExePath` set, PATH
 * untouched. TWIN: noCwdSearchEnv.
 *
 * @param {NodeJS.ProcessEnv} env
 */
export function noCwdSearchEnv(env) {
  const wanted = NO_CWD_SEARCH.toUpperCase();
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() !== wanted) out[key] = value;
  }
  out[NO_CWD_SEARCH] = "1";
  return out;
}

/**
 * Turn off Windows' current-directory command search for this process and
 * every child it starts; a no-op elsewhere and when already set. Node's spawn
 * of a bare name checks this process's environment, so without it a `git.exe`
 * committed at a project's root runs in place of git.
 * TWIN: disableCwdCommandSearch in packages/llm-client/src/command-path.ts.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {NodeJS.Platform} [platform]
 */
export function disableCwdCommandSearch(env = process.env, platform = process.platform) {
  if (platform !== "win32") return;
  const wanted = NO_CWD_SEARCH.toUpperCase();
  if (Object.keys(env).some((key) => key.toUpperCase() === wanted)) return;
  env[NO_CWD_SEARCH] = "1";
}

/**
 * cmd.exe by absolute path, from `SystemRoot`; the bare name when it is unset.
 * Spawned by bare name with cwd = a project, a `cmd.exe` the repository
 * committed at its root would run every command line built here.
 * TWIN: windowsCmdExe in packages/llm-client/src/exec.ts.
 */
function windowsCmdExe() {
  const root = process.env.SystemRoot ?? process.env.windir;
  return root && win32.isAbsolute(root) ? win32.join(root, "System32", "cmd.exe") : "cmd.exe";
}

/**
 * The binary and environment for a cmd.exe line that must not run anything
 * from `cwd`: a bare name resolved from PATH, else left to cmd.exe in
 * {@link pathOnlyEnv}; the child gets `NoDefaultCurrentDirectoryInExePath`
 * either way, so an npm cmd-shim's bare `node` comes from PATH too.
 * TWIN: pathOnlyInvocation in packages/llm-client/src/exec.ts.
 */
function pathOnlyInvocation(binary, cwd, env) {
  const base = env ?? process.env;
  if (!isBareCommandName(binary)) return { binary, env: noCwdSearchEnv(base) };
  const projectDir = cwd ?? process.cwd();
  const resolved = resolveCommandOnPath(binary, { projectDir, env: base });
  return resolved
    ? { binary: resolved, env: noCwdSearchEnv(base) }
    : { binary, env: pathOnlyEnv(base, { projectDir }) };
}

/**
 * Windows-safe synchronous CLI invocation (GH #37/#68/#69).
 *
 * On Windows, routes .cmd shims through cmd.exe with a self-quoted verbatim
 * command line (windowsVerbatimArguments) to avoid EINVAL (#37) and the
 * DEP0190 shell:true+args deprecation (#69), self-quoting each token so
 * embedded spaces survive (#68). On other platforms, plain execFileSync.
 *
 * @param {string} binary    Binary name or absolute path.
 * @param {string[]} args    Argument list.
 * @param {object} options   execFileSync options (encoding, timeout, stdio, …),
 *                           plus `logInvocation: false` to keep a call to a tool
 *                           that is not a vendor CLI out of `claude_commands.log`,
 *                           and `searchPathOnly: false` to let a bare name come
 *                           from the project (see {@link spawnCli}).
 */
export function execFileSyncCli(binary, args, options) {
  const [file, argv, opts] = syncInvocation(binary, args, options, "execFileSyncCli");
  return execFileSync(file, argv, { ...opts, windowsHide: true });
}

/**
 * {@link execFileSyncCli} that never throws on a non-zero exit: it returns
 * spawnSync's result, so a caller keeps the child's stderr when it succeeds
 * too (warnings a successful command printed).
 *
 * @param {string} binary    Binary name or absolute path.
 * @param {string[]} args    Argument list.
 * @param {object} options   spawnSync options (encoding, input, timeout, stdio, …).
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function spawnSyncCli(binary, args, options) {
  const [file, argv, opts] = syncInvocation(binary, args, options, "spawnSyncCli");
  return spawnSync(file, argv, { ...opts, windowsHide: true });
}

/**
 * The `[file, args, options]` a synchronous spawn runs, logged; cmd.exe on
 * Windows. The caller adds `windowsHide`, where the policy test can see it.
 */
function syncInvocation(binary, args, withLogOption, via) {
  const { logInvocation = true, searchPathOnly = true, ...options } = withLogOption ?? {};
  if (process.platform === "win32") {
    if (searchPathOnly) ({ binary, env: options.env } = pathOnlyInvocation(binary, options.cwd, options.env));
    assertNoWindowsEnvExpansion([binary, ...args], options.env ?? process.env);
    const cmdLine = buildWindowsCliCommandLine(binary, args);
    if (logInvocation) logCliInvocation({ binary, args, cwd: options.cwd, via, commandLine: cmdLine });
    // Outer quote pair: cmd.exe /s strips only the outermost quotes, keeping
    // per-token inner quotes (spaced paths) intact.
    return [windowsCmdExe(), ["/d", "/v:off", "/s", "/c", `"${cmdLine}"`], {
      ...options,
      windowsVerbatimArguments: true,
    }];
  }
  if (logInvocation) logCliInvocation({ binary, args, cwd: options.cwd, via });
  return [binary, args, options];
}

/**
 * Windows-safe async CLI spawn (GH #37/#68/#69).
 *
 * Returns a ChildProcess. On Windows, routes through cmd.exe with a
 * self-quoted verbatim command line instead of shell:true+args, eliminating
 * EINVAL on .cmd shims (#37) and the DEP0190 deprecation (#69).
 *
 * @param {string} binary    Binary name or absolute path.
 * @param {string[]} args    Argument list.
 * @param {object} [withPathOption] spawn options (cwd, env, stdio, …). Do NOT
 *                           pass shell — this function handles Windows safely.
 *                           `searchPathOnly` (Windows, on by default) runs a bare
 *                           name from absolute PATH entries outside `cwd`, never
 *                           from the project; pass `false` only for a command the
 *                           project itself may supply (n-dx's own `rex` as a dev
 *                           dependency). TWIN: SpawnCliOptions.searchPathOnly.
 */
export function spawnCli(binary, args, withPathOption = {}) {
  const { searchPathOnly = true, ...options } = withPathOption;
  if (process.platform === "win32") {
    if (searchPathOnly) ({ binary, env: options.env } = pathOnlyInvocation(binary, options.cwd, options.env));
    assertNoWindowsEnvExpansion([binary, ...args], options.env ?? process.env);
    const cmdLine = buildWindowsCliCommandLine(binary, args);
    logCliInvocation({ binary, args, cwd: options.cwd, via: "spawnCli", commandLine: cmdLine });
    return spawn(windowsCmdExe(), ["/d", "/v:off", "/s", "/c", `"${cmdLine}"`], {
      windowsHide: true,
      ...options,
      windowsVerbatimArguments: true,
    });
  }
  logCliInvocation({ binary, args, cwd: options.cwd, via: "spawnCli" });
  return spawn(binary, args, { ...options, windowsHide: true });
}
