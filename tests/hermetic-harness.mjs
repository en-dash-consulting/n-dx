/**
 * The hermetic test harness: one place that decides what environment a test
 * worker runs in and what environment the CLIs it spawns see.
 *
 * Two layers, because they guard different things:
 *
 * 1. `installWorkerEnv()` — the worker's own `process.env`, applied by the
 *    setupFile `tests/setup-hermetic-env.js` before any test module loads. It
 *    removes ambient session and git variables, writes the shared fixture
 *    gitconfig, points the ndx home, CODEX_HOME and CLAUDE_CONFIG_DIR at temp directories and turns hench's OS
 *    sandbox off. In-process code and every child inherits it. PATH and the
 *    user's home are left alone here: in-process tests find real tools (go,
 *    php, pnpm) the way they always have.
 *
 * 2. `hermeticEnv()` — the environment for a spawned CLI. On top of the worker
 *    env it gives the child a PATH built as an allow-list, a temp home, a temp
 *    TMPDIR, a throwaway Claude config directory, and the fetch recorder, so a
 *    child that reaches the network fails the test (see
 *    `tests/setup-hermetic-env.js`). The e2e `run*` helpers and the package e2e
 *    helpers build every spawn env through it.
 *
 * Everything is computed once per worker and kept on `globalThis`: the shared
 * (`isolate: false`) projects re-run setupFiles before every test file in the
 * same process, and nothing here spawns a process.
 *
 * The per-worker temp directories carry the run id that the globalSetup
 * `tests/setup-hermetic-run.js` puts in {@link RUN_ID_ENV}, and its teardown
 * removes them ({@link removeRunDirs}). A worker's own `exit` handler is not
 * enough: vitest stops a fork worker with SIGTERM, and `exit` never fires.
 *
 * @see TESTING.md#hermetic-harness
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const IS_WIN = process.platform === "win32";
const STATE = Symbol.for("n-dx.test-hermetic-harness");
const REPO_ROOT = join(import.meta.dirname, "..");

/** The recorder every harness-built child loads through NODE_OPTIONS. */
export const FETCH_RECORDER_URL = pathToFileURL(
  join(import.meta.dirname, "fixtures", "no-network", "fetch-recorder.mjs"),
).href;
const RECORDER_FLAG = `--import=${FETCH_RECORDER_URL}`;

/** @returns {Record<string, any>} */
function state() {
  globalThis[STATE] ??= {};
  return globalThis[STATE];
}

// ---------------------------------------------------------------------------
// Per-run temp directories
// ---------------------------------------------------------------------------

/** The variable the globalSetup passes each run's id to its workers in. */
export const RUN_ID_ENV = "NDX_TEST_RUN_ID";

/** Prefixes of the temp directories a worker creates under `tmpdir()`. */
const RUN_DIR_PREFIXES = ["ndx-h-", "ndx-test-codex-", "ndx-test-home-"];

/**
 * A new temp directory for `prefix` (one of {@link RUN_DIR_PREFIXES}), named
 * with the run id when the worker has one, so its run's teardown finds it. It
 * is also removed on the worker's own exit, for a process that exits normally.
 */
function makeWorkerDir(prefix) {
  const runId = process.env[RUN_ID_ENV];
  const dir = mkdtempSync(join(tmpdir(), runId ? `${prefix}${runId}-` : prefix));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * Remove the temp directories created by the run `runId`, and only those: a
 * run started at the same time has another id. Returns the removed names.
 *
 * @param {string} runId
 * @param {string} [dir] the temp directory the workers used
 * @returns {string[]}
 */
export function removeRunDirs(runId, dir = tmpdir()) {
  if (!runId) throw new Error("removeRunDirs: a run id is required");
  const own = RUN_DIR_PREFIXES.map((prefix) => `${prefix}${runId}-`);
  const removed = readdirSync(dir).filter((name) => own.some((prefix) => name.startsWith(prefix)));
  for (const name of removed) rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  return removed;
}

// ---------------------------------------------------------------------------
// Layer 1: the worker's own environment
// ---------------------------------------------------------------------------

/**
 * Git's command-line config scope and repository location, as listed by
 * `git rev-parse --local-env-vars` (git 2.43), kept static so setup spawns
 * nothing. They outrank the global file, so a host value leaks into every
 * fixture and every CLI an e2e test spawns, and a location variable makes
 * fixture commands act on another repository.
 *
 * Found: the Claude desktop Terminal panel exports
 * GIT_CONFIG_PARAMETERS='safe.bareRepository=explicit' 'core.fsmonitor='.
 * `ndx work` runs launched there inherit it, git refuses to discover a bare
 * repository, and listWorktrees returns [] for one.
 */
const GIT_LOCAL_ENV_VARS = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
];

/**
 * Apply the worker environment to `process.env`. Idempotent; call it from a
 * setupFile so it runs before any test module reads the environment.
 */
export function installWorkerEnv() {
  clearSessionEnv();
  process.env.GIT_CONFIG_GLOBAL = fixtureGitConfig();
  for (const name of GIT_LOCAL_ENV_VARS) delete process.env[name];
  for (const name of Object.keys(process.env)) {
    if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)) delete process.env[name];
  }
  installNdxHome();
  installCodexHome();
  installClaudeConfigDir();
  // Production confines every agent command in an OS sandbox and refuses an
  // autonomous run when no backend is usable. Many hosts that run the suite
  // have none (Linux CI without bubblewrap, Seatbelt nested inside an agent
  // harness), so the loop tests would test the refusal. The confinement is
  // tested directly in packages/hench/tests/unit/guard/sandbox.test.ts, which
  // injects its own setting. NDX_SANDBOX=on runs the whole suite confined.
  if (process.env.NDX_SANDBOX === undefined) process.env.NDX_SANDBOX = "off";
}

/**
 * Variables the ambient session exports that production code is right to
 * read, so a test must control them rather than inherit them.
 */
function clearSessionEnv() {
  // `hench record` finds the live Claude Code transcript through
  // CLAUDE_CODE_SESSION_ID (CLAUDE_CONFIG_DIR relocates it), and a test of the
  // record path asserted against a real, growing transcript. Codex-assisted
  // tests must likewise never discover the ambient rollout. Tests that want a
  // transcript pass `--transcript=<fixture>`.
  // CODEX_HOME is replaced, not cleared: see installCodexHome().
  delete process.env.CODEX_THREAD_ID;
  delete process.env.CLAUDE_CODE_SESSION_ID;
  // CLAUDE_CONFIG_DIR is replaced, not cleared: see installClaudeConfigDir().
  // `ndx work` marks its hench run with NDX_AGENT_RUN=1 and hench's test gate
  // inherits it; `ndx migrate` refuses under it. Tests that want the refusal
  // set it on the spawn (tests/e2e/cli-agent-run-env.test.js).
  delete process.env.NDX_AGENT_RUN;
  // Managed child ownership must not suppress standalone assisted fixtures.
  delete process.env.NDX_MANAGED_USAGE;
  // `packages/core/cli.js` exports NDX_CLI_PATH and the gate inherits it;
  // graview then asks that real CLI for its sidecar and `serve` exits 2.
  // Tests that need the variable set it on their own spawn.
  delete process.env.NDX_CLI_PATH;
  // `rex init` gives a new project an empty v2 tree; most fixtures build a v1
  // PRD on it, so the suites keep v1 as their init default. Tests of the v2
  // default delete it from their spawn env (INIT_LAYOUT_ENV in
  // packages/rex/src/cli/commands/init.ts).
  process.env.NDX_INIT_LAYOUT = "v1";
  // A title past ten words asks the light-tier model for a short title, and on
  // a developer's machine the vendor CLI is installed. Tests of generation
  // inject a completer (packages/rex/src/analyze/short-title-generate.ts).
  process.env.NDX_TEST_NO_SHORT_TITLE_CALLS = "1";
}

/** Git parses backslashes in config values as escapes. */
const gitConfigPathValue = (path) => path.split("\\").join("/");

/**
 * The worker's git config for every fixture repository, through
 * GIT_CONFIG_GLOBAL (git 2.32+), which every process the worker spawns
 * inherits and {@link hermeticEnv} adds to a spawn env that leaves it out. Identity so
 * commits succeed, LF endings so byte-exact assertions hold on Windows,
 * signing off, an empty hooks directory so a host `core.hooksPath` cannot run,
 * and empty `core.excludesFile` / `core.attributesFile`: unset, git reads
 * `$XDG_CONFIG_HOME/git/ignore`, which GIT_CONFIG_GLOBAL does not replace, and
 * a host ignore file listing `.env` hid it from every fixture's `git status`.
 * The system config stays: Git for Windows keeps fscache and the credential
 * helper there, and its `core.autocrlf=true` is overridden here.
 *
 * One per worker, inside its harness root and removed with it: a path
 * shared on the machine let another checkout's harness, writing different
 * content, replace the file under this one's running tests.
 *
 * @returns {string} the gitconfig path
 */
function fixtureGitConfig() {
  const s = state();
  if (s.gitConfigPath) return s.gitConfigPath;

  const dir = join(harnessRoot(), "git");
  const hooksDir = join(dir, "no-hooks");
  const configPath = join(dir, "gitconfig");
  const excludesPath = join(dir, "ignore");
  const attributesPath = join(dir, "attributes");
  const content = [
    "# Written by tests/hermetic-harness.mjs for every vitest worker. Safe to delete.",
    "[user]",
    "\tname = Test",
    "\temail = test@test.com",
    "[core]",
    "\tautocrlf = false",
    "\teol = lf",
    `\thooksPath = ${gitConfigPathValue(hooksDir)}`,
    `\texcludesFile = ${gitConfigPathValue(excludesPath)}`,
    `\tattributesFile = ${gitConfigPathValue(attributesPath)}`,
    "[commit]",
    "\tgpgsign = false",
    "",
  ].join("\n");

  mkdirSync(hooksDir, { recursive: true });
  writeFileSync(excludesPath, "");
  writeFileSync(attributesPath, "");
  writeFileSync(configPath, content, "utf-8");
  s.gitConfigPath = configPath;
  return configPath;
}

/**
 * Point the ndx home at an empty temp directory. sourcevision's pack loader
 * looks in `<ndx home>/packs` before module resolution, and the ndx home also
 * holds the per-user credential store, so a developer's real one must never
 * be read (tests/e2e/credential-isolation-setup-policy.test.js).
 *
 * Sets `N_DX_HOME`, the lower-precedence name, and clears `NDX_HOME`, so a
 * test that wants a home of its own sets either name and wins. Also clears
 * the inherited validation-slot variables, slot count included: a suite started by a hench gate
 * inherits NDX_VALIDATION_SLOT_DIR, which names the real slot and wins over
 * the ndx home, and a test taking a slot would queue behind its own gate.
 */
function installNdxHome() {
  const s = state();
  s.ndxHome ??= makeWorkerDir("ndx-test-home-");
  process.env.N_DX_HOME = s.ndxHome;
  delete process.env.NDX_HOME;
  delete process.env.NDX_VALIDATION_SLOT;
  delete process.env.NDX_VALIDATION_SLOT_DIR;
  // The slot count a developer may set in a shell profile (#1194): with more
  // than one, a test that holds the slot and expects the next run to wait
  // would find a free one.
  delete process.env.NDX_VALIDATION_SLOTS;
}

/**
 * Point `CODEX_HOME` at an empty temp directory. Unset, llm-client reads
 * `~/.codex/config.toml` (packages/llm-client/src/codex-user-config.ts): a
 * developer's real config would steer the provider tests, and inside hench's
 * sandbox the read is refused and rethrown, failing every Codex path.
 *
 * A test that wants a Codex config of its own sets `CODEX_HOME` (or unsets it
 * and points `HOME` at a fixture). Spawned CLIs do not inherit this one; see
 * {@link hermeticEnv}.
 */
function installCodexHome() {
  const s = state();
  s.codexHome ??= makeWorkerDir("ndx-test-codex-");
  process.env.CODEX_HOME = s.codexHome;
}

/**
 * Point `CLAUDE_CONFIG_DIR` at the worker's throwaway {@link claudeConfigDir}.
 * The worker keeps the real home, so unset, in-process code resolves Claude
 * Code's config through `homedir()` and reads the developer's real
 * `~/.claude.json` (packages/core/claude-integration.js, hench's
 * claude-mcp-registration, session-usage and sandbox). Harness-built children
 * get the same directory.
 *
 * A test that needs it unset or elsewhere sets it in its own `beforeEach` and
 * restores it in `afterEach`.
 */
function installClaudeConfigDir() {
  process.env.CLAUDE_CONFIG_DIR = claudeConfigDir();
}

/** The worker's empty `CODEX_HOME`, or undefined before `installWorkerEnv()`. */
export function workerCodexHome() {
  return state().codexHome;
}

// ---------------------------------------------------------------------------
// Layer 2: the environment of a spawned CLI
// ---------------------------------------------------------------------------

/**
 * The per-worker root every spawn-side directory lives in. Realpath'd: on
 * macOS `tmpdir()` is under `/var`, a symlink to `/private/var`, and a child
 * reports the resolved path.
 */
function harnessRoot() {
  const s = state();
  if (s.root) return s.root;
  s.root = realpathSync(makeWorkerDir("ndx-h-"));
  return s.root;
}

/**
 * The temp home every harness-built child sees: HOME, XDG_*_HOME and, on
 * Windows, USERPROFILE, APPDATA and LOCALAPPDATA. One per worker.
 *
 * @returns {{ home: string, tmp: string, vars: Record<string, string> }}
 */
export function harnessHome() {
  const s = state();
  if (s.home) return s.home;
  const root = harnessRoot();
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  const vars = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
  };
  if (IS_WIN) {
    Object.assign(vars, {
      USERPROFILE: home,
      APPDATA: join(home, "AppData", "Roaming"),
      LOCALAPPDATA: join(home, "AppData", "Local"),
      TEMP: tmp,
      TMP: tmp,
    });
  } else {
    vars.TMPDIR = tmp;
  }
  for (const dir of [tmp, ...Object.values(vars)]) mkdirSync(dir, { recursive: true });
  seedUpdateCheck(tmp);
  s.home = { home, tmp, vars };
  return s.home;
}

/**
 * Every `ndx` command that is not quiet or static checks the npm registry for
 * a newer version, caching the answer for a day in `<tmpdir>/n-dx-update-check.json`
 * (packages/core/update-check.js). A child with the temp TMPDIR above would
 * fetch on every spawn, and the recorder would fail the test. A fresh cache
 * naming this checkout's own version answers instead: no request, no notice.
 */
function seedUpdateCheck(tmp) {
  const { version } = JSON.parse(readFileSync(join(REPO_ROOT, "packages", "core", "package.json"), "utf-8"));
  writeFileSync(
    join(tmp, "n-dx-update-check.json"),
    JSON.stringify({ checkedAt: Date.now(), latestVersion: version }),
  );
}

/** Throwaway `CLAUDE_CONFIG_DIR` for the worker and every harness-built spawn. */
export function claudeConfigDir() {
  const s = state();
  if (s.claudeConfigDir) return s.claudeConfigDir;
  const dir = join(harnessRoot(), "claude-config");
  mkdirSync(dir, { recursive: true });
  s.claudeConfigDir = dir;
  return dir;
}

/** The file harness-built children append refused URLs to. */
export function fetchLogPath() {
  const s = state();
  s.fetchLog ??= join(harnessRoot(), "fetch.log");
  return s.fetchLog;
}

/**
 * Read and clear the URLs harness-built children tried to fetch since the last
 * call. Returns [] without touching the disk when no spawn env was built.
 *
 * @returns {string[]}
 */
export function takeFetchedUrls() {
  const log = state().fetchLog;
  if (!log || !existsSync(log) || statSync(log).size === 0) return [];
  const urls = readFileSync(log, "utf-8").split("\n").filter(Boolean);
  writeFileSync(log, "");
  return urls;
}

/** `name` on `dirs`, honouring PATHEXT on Windows. No spawn. */
function findOnPath(name, dirs) {
  const exts = IS_WIN ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean) : [""];
  for (const dir of dirs) {
    for (const ext of IS_WIN ? ["", ...exts] : exts) {
      const candidate = join(dir, name + ext);
      if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
  return undefined;
}

/** Split a PATH value into entries. */
function pathEntries(value) {
  return (value ?? "").split(delimiter).filter(Boolean);
}

/** Case-insensitive on Windows, where `C:\Git\cmd` and `c:\git\CMD` are one. */
const entryKey = (entry) => (IS_WIN ? entry.toLowerCase() : entry);

/** The worker's ambient PATH, whatever the variable's letter case. */
function ambientPath() {
  return readVar(process.env, "PATH").value;
}

/**
 * The allow-listed PATH entries every harness-built child gets, computed from
 * the worker's ambient PATH by file lookups only.
 *
 * POSIX: a per-worker directory holding `node` and `git` symlinks, then the
 * system directories. node's own directory is not listed: a global
 * `npm i -g @n-dx/core` puts `ndx` and `rex` beside node, and those are the
 * binaries the harness exists to hide.
 *
 * Windows: node's directory (the official installer puts global npm bins in
 * %APPDATA%\npm, but nvm-windows and fnm put them beside node, so there a
 * global `ndx`/`rex` is not hidden), the directories of git and of Git for Windows' `sh` (`usr\bin`, also
 * derived from git's install when `sh` is not on PATH), and the system
 * directories under SystemRoot.
 *
 * @returns {string[]}
 */
export function hermeticPathEntries() {
  const s = state();
  if (s.pathEntries) return s.pathEntries;
  const ambient = pathEntries(ambientPath());
  const git = findOnPath("git", ambient);
  const entries = IS_WIN ? windowsEntries(ambient, git) : posixEntries(git);
  const seen = new Set();
  s.pathEntries = entries.filter((entry) => {
    const key = entryKey(entry);
    if (seen.has(key) || !existsSync(entry)) return false;
    seen.add(key);
    return true;
  });
  return s.pathEntries;
}

function posixEntries(git) {
  const bin = join(harnessRoot(), "bin");
  mkdirSync(bin, { recursive: true });
  const links = { node: process.execPath };
  if (git) links.git = realpathSync(git);
  // The root is new per worker, so the links cannot exist yet.
  for (const [name, target] of Object.entries(links)) symlinkSync(target, join(bin, name));
  return [bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
}

function windowsEntries(ambient, git) {
  const entries = [dirname(process.execPath)];
  if (git) {
    entries.push(dirname(git));
    // Git for Windows: <root>\cmd\git.exe, sh in <root>\usr\bin and <root>\bin.
    const gitRoot = dirname(dirname(git));
    entries.push(join(gitRoot, "usr", "bin"), join(gitRoot, "bin"));
  }
  const sh = findOnPath("sh", ambient);
  if (sh) entries.push(dirname(sh));
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? "C:\\Windows";
  const system32 = join(systemRoot, "System32");
  entries.push(system32, systemRoot, join(system32, "Wbem"), join(system32, "WindowsPowerShell", "v1.0"));
  return entries;
}

/**
 * Every key in `env` that names `name` (any letter case on Windows), and the
 * value the test meant: on Windows `{ ...process.env, PATH }` carries both the
 * inherited `Path` and the new `PATH`, and the one that differs from the
 * worker's own is the test's.
 */
function readVar(env, name) {
  const keys = IS_WIN
    ? Object.keys(env).filter((key) => key.toUpperCase() === name)
    : Object.hasOwn(env, name) ? [name] : [];
  const ambient = process.env[name];
  const values = keys.map((key) => env[key]);
  const chosen = values.find((value) => value !== ambient) ?? values[0];
  return { keys, value: chosen };
}

function setVar(env, name, value) {
  for (const key of readVar(env, name).keys) delete env[key];
  if (value !== undefined) env[name] = value;
}

/**
 * The PATH for a child. A PATH the test did not change, or built by adding
 * entries to the ambient one, becomes the test's own entries followed by the
 * allow-list: a fake bin directory a test prepends still wins, and the rest
 * of the ambient PATH (a decoy `rex`, a global `ndx`) is dropped. A PATH that
 * leaves ambient entries out is the test's deliberate choice and is kept.
 */
function childPath(value, { ambientPath: keepAmbient = false, tools = [] }) {
  if (keepAmbient) return value ?? ambientPath();
  const ambient = pathEntries(ambientPath());
  const ambientKeys = new Set(ambient.map(entryKey));
  const given = value === undefined ? ambient : pathEntries(value);
  const givenKeys = new Set(given.map(entryKey));
  if (!ambient.every((entry) => givenKeys.has(entryKey(entry)))) return value;
  const added = given.filter((entry) => !ambientKeys.has(entryKey(entry)));
  return [...added, ...hermeticPathEntries(), ...toolDirs(tools, ambient)].join(delimiter);
}

/**
 * The ambient directory of each named tool, after the allow-list so it cannot
 * shadow node or git. Throws when a tool is not installed, so a test that
 * needs one says so instead of failing on ENOENT.
 */
function toolDirs(tools, ambient) {
  return tools.map((tool) => {
    const found = findOnPath(tool, ambient);
    if (!found) throw new Error(`hermeticEnv: the test needs \`${tool}\`, which is not on the worker's PATH`);
    return dirname(found);
  });
}

/**
 * Vendor credentials, endpoints and CLI-path overrides a developer or a CI
 * runner may export. Copied into a child, they let a CLI under test bill a
 * real account, reach a real hub, or run another install's binary. Each is
 * dropped from a spawn env unless the test set it (see {@link hermeticEnv}).
 * The list is the names the packages' own sources read.
 */
export const AMBIENT_CREDENTIAL_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEX_ACCESS_TOKEN",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "TYPESAFE_API_KEY",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "CLAUDE_CLI_PATH",
  "NDX_CLI_PATH",
  "N_DX_CLI_PATH",
  "NDX_GRAVIEW_BIN",
  "NDX_HUB_URL",
  "NDX_TOKEN_FILE",
];

/**
 * @typedef {object} HarnessOptions
 * @property {boolean} [network] Let the child reach the network: no fetch
 *   recorder. Opt in only in the test that needs it.
 * @property {string[]} [tools] Real tools the child needs beyond node and git
 *   (npm, go, php): each one's ambient directory joins the end of the PATH.
 * @property {boolean} [ambientPath] Keep the worker's whole PATH. Prefer
 *   `tools`; this is for a test about PATH lookup itself.
 */

/**
 * The environment for a spawned CLI.
 *
 * `env` is what the test would have passed to the spawn (default
 * `process.env`). A home, temp or PATH variable counts as the test's choice
 * only when its value differs from the worker's own; a copy of the worker's
 * value is replaced by the harness's. `CLAUDE_CONFIG_DIR` is always the
 * throwaway one: no test has a reason to write the developer's real Claude
 * config, and `ndx init` registers MCP servers through the real `claude`.
 * The worker's own `CODEX_HOME` is dropped, so the child reads `.codex` under
 * its home; a `CODEX_HOME` the test set is kept. `GIT_CONFIG_GLOBAL` is the
 * worker's git config unless the test set one. Each of
 * {@link AMBIENT_CREDENTIAL_VARS} is dropped when its value is the worker's
 * own, by the same rule as the home variables; a value the test set is kept.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {HarnessOptions} [options]
 * @returns {Record<string, string>}
 */
export function hermeticEnv(env = process.env, { network = false, ambientPath: keepPath = false, tools = [] } = {}) {
  const out = { ...env };

  for (const name of AMBIENT_CREDENTIAL_VARS) {
    const given = readVar(out, name).value;
    setVar(out, name, given !== undefined && given !== process.env[name] ? given : undefined);
  }
  for (const [name, value] of Object.entries(harnessHome().vars)) {
    const given = readVar(out, name).value;
    const chosen = given !== undefined && given !== process.env[name] ? given : value;
    setVar(out, name, chosen);
  }
  if (!IS_WIN) {
    // A Windows-only home variable a test copied through is meaningless here.
    for (const name of ["USERPROFILE", "APPDATA", "LOCALAPPDATA"]) {
      if (out[name] === process.env[name]) delete out[name];
    }
  }
  setVar(out, "PATH", childPath(readVar(out, "PATH").value, { ambientPath: keepPath, tools }));
  if (IS_WIN) {
    // cmd.exe, PATHEXT lookup and Winsock need these even in a minimal env.
    for (const name of ["SystemRoot", "PATHEXT", "ComSpec", "WINDIR"]) {
      if (readVar(out, name.toUpperCase()).value === undefined && process.env[name] !== undefined) {
        out[name] = process.env[name];
      }
    }
  }

  const nodeOptions = (readVar(out, "NODE_OPTIONS").value ?? "").split(/\s+/).filter(Boolean)
    .filter((flag) => flag !== RECORDER_FLAG);
  if (network) {
    setVar(out, "NODE_OPTIONS", nodeOptions.length ? nodeOptions.join(" ") : undefined);
    setVar(out, "NDX_TEST_FETCH_LOG", undefined);
  } else {
    setVar(out, "NODE_OPTIONS", [...nodeOptions, RECORDER_FLAG].join(" "));
    const log = readVar(out, "NDX_TEST_FETCH_LOG").value;
    setVar(out, "NDX_TEST_FETCH_LOG", log && log !== process.env.NDX_TEST_FETCH_LOG ? log : fetchLogPath());
    // npm (a `tools: ["npm"]` child) checks the registry for its own update on
    // its first run in the fresh temp home. npm reads npm_config_* in any
    // case; readVar matches Windows keys uppercased. A value already set is kept.
    if (readVar(out, "NPM_CONFIG_UPDATE_NOTIFIER").value === undefined) setVar(out, "NPM_CONFIG_UPDATE_NOTIFIER", "false");
  }

  // CODEX_HOME outranks HOME. The worker's empty one, copied through, would
  // hide `.codex` under the child's home (the temp home, or one the test
  // chose); a value the test set is kept.
  if (readVar(out, "CODEX_HOME").value === state().codexHome) setVar(out, "CODEX_HOME", undefined);
  // A spawn env built without the worker's would leave the child's git, and
  // every git it starts, on the temp home's missing ~/.gitconfig and the XDG
  // ignore file. A value the test set is kept.
  if (readVar(out, "GIT_CONFIG_GLOBAL").value === undefined) setVar(out, "GIT_CONFIG_GLOBAL", fixtureGitConfig());

  out.CLAUDE_CONFIG_DIR = claudeConfigDir();
  return out;
}

/**
 * Spawn options with a harness-built env. `opts.harness` carries the
 * {@link HarnessOptions} and is not passed to the spawn.
 *
 * @template {{ env?: Record<string, string | undefined>, harness?: HarnessOptions }} T
 * @param {T} [opts]
 * @returns {Omit<T, "harness"> & { env: Record<string, string> }}
 */
export function withHarnessEnv(opts = /** @type {T} */ ({})) {
  const { harness, ...rest } = opts;
  return { ...rest, env: hermeticEnv(opts.env ?? process.env, harness) };
}
