/**
 * Unified config command for n-dx.
 *
 * Usage:
 *   n-dx config [dir]                    Show all package configs
 *   n-dx config <key> [dir]              Get a specific value (e.g. hench.model)
 *   n-dx config <key> <value> [dir]      Set a specific value
 *   n-dx config --json [dir]             Output as JSON
 */

import {
  readFile,
  writeFile,
  access,
  constants,
  stat,
  mkdir,
  rename,
  rm,
} from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createRequire } from "node:module";
import { execFileSyncCli, spawnSyncCli } from "./win-spawn.js";
import { relativeToRoot, resolveLayout, resolveNdxHome } from "./layout.js";
import {
  describeUnrestrictedFile,
  restrictFileToOwner,
} from "./file-permissions.js";
import { gitIgnoreStatus, isGitTracked } from "./gitignore.js";
export { quoteWindowsToken, buildWindowsCliCommandLine } from "./win-spawn.js";

/**
 * The two project config files, as selector tokens.
 *
 * These are *which file*, not *where it is*: on the `.ndx/` layout the shared
 * one is `.ndx/config.json` and the local one `.ndx/config.local.json`. Pass a
 * token to {@link projectConfigPath} to get the path, or to
 * {@link projectConfigLabel} to get the name to print. Nothing joins them to a
 * root directly — that is what made the layout a decision taken here rather
 * than by the resolver.
 */
export const PROJECT_CONFIG_FILE = "shared";

/**
 * The untracked file every API key `ndx config` writes ends up in.
 *
 * Exported because `ndx ci` checks that git is not tracking it: its whole
 * safety rests on being ignored, so the selector has to be the same token in
 * both places rather than two literals that can drift.
 */
export const LOCAL_CONFIG_FILE = "local";

/**
 * Where a project config file lives, for the layout this project is on.
 *
 * @param {string} dir  Project root.
 * @param {string} which  {@link PROJECT_CONFIG_FILE} or {@link LOCAL_CONFIG_FILE}.
 * @returns {string} Absolute path.
 */
export function projectConfigPath(dir, which) {
  const layout = resolveLayout(dir);
  return which === LOCAL_CONFIG_FILE ? layout.localConfigFile : layout.configFile;
}

/**
 * What to call a project config file in a message the operator reads.
 *
 * Root-relative, so it is a path they can act on: a warning that says to move a
 * key into `.n-dx.local.json` sends them to a file that does not exist on a
 * project whose config lives in `.ndx/`.
 *
 * @param {string} dir  Project root.
 * @param {string} which  {@link PROJECT_CONFIG_FILE} or {@link LOCAL_CONFIG_FILE}.
 * @returns {string}
 */
export function projectConfigLabel(dir, which) {
  return relativeToRoot(resolveLayout(dir), projectConfigPath(dir, which));
}

const LLM_VENDOR = {
  CLAUDE: "claude",
  CODEX: "codex",
  GOOGLE: "google",
  LOCAL: "local",
};

const LLM_VENDORS = Object.values(LLM_VENDOR);

/**
 * How the API-key file is actually protected on this platform.
 *
 * Stated per-platform because the help text used to promise "0600 (owner-only)"
 * everywhere. On Windows that was false: `fs.chmod` cannot express a POSIX mode
 * and leaves the DACL untouched, so the key stayed readable by other users while
 * the docs said otherwise. See file-permissions.js.
 */
const API_KEY_PERMISSION_NOTE = process.platform === "win32"
  ? "File ACL restricted to your user account (verified; warns if it cannot be)."
  : "File permissions set to 0600 (owner-only) for security.";

/**
 * Settings that are written to .n-dx.local.json instead of .n-dx.json.
 *
 * Two kinds live here, for two different reasons:
 *
 * - **Machine-specific paths** (`*.cli_path`, `cli.claudePath`, `hench.claudePath`) differ per developer machine, so
 *   sharing them through git would break a teammate's checkout. The loaders
 *   also honour them from the shared file only once the repository is
 *   trusted, since they pick the binary that runs (llm-client
 *   `credential-routing.ts`).
 * - **Secrets** (`*.api_key`). `.n-dx.json` is meant to be committed — it
 *   carries zone pins, the vendor, the dashboard port — and `ndx init` never
 *   gitignores it. A key written there is one `git add -A` away from the
 *   remote. `.n-dx.local.json` is gitignored by init and by the shipped
 *   template, and every reader already merges it over the shared file.
 *
 * - **Credential routing** (`*.api_endpoint`, `llm.google.apiKeyEnv`,
 *   `hench.apiKeyEnv`): where a key is sent and which variable is sent as
 *   one. The loaders honour these from the shared file only once the
 *   repository is trusted (llm-client `credential-routing.ts`, hench
 *   `applyRepoTrust`), so writing the user's own choice there would have it
 *   ignored and mark their repository untrusted.
 * - **Credential choice** (`llm.<vendor>.auth`): which of the user's own
 *   credentials a vendor gets. `api` from the shared file is credential
 *   routing too (it sends the user's stored key), so it goes where the
 *   user's other credential settings go. Unlike the others, a committed
 *   auth is a supported team setting (a repository's `cli` or `auto` always
 *   applies), so the local value overrides it and never removes it — see
 *   {@link SHARED_COPY_KEPT_SUFFIXES}.
 *
 * - **Security posture** (`web.auth`): whether the dashboard requires the
 *   per-user token is the user's decision, not the repository's, so `ndx
 *   start` ignores `web.auth: false` in the shared file. Writing it there
 *   would leave auth on and print a warning on every start.
 * - **The user's gh login** (`web.sidecarGithubReads`): whether branch health
 *   and the Sidecar run gh with the user's own login. The dashboard's
 *   Settings › Project switch saves it locally; a true in the shared file
 *   applies only once the repository is trusted, so writing the user's choice
 *   there would do nothing in an untrusted checkout and commit it for every
 *   clone. A committed value is the repository's, so the local value
 *   overrides it and never removes it — see {@link SHARED_COPY_KEPT_SETTINGS}.
 *
 * Keyed by section, then by the setting path within that section. `llm`
 * entries are matched by suffix so `llm.claude.api_key`, `llm.codex.api_key`
 * and `llm.google.api_key` all route without listing each vendor. `hench` is
 * a package, not a project section: {@link handleSetPackageConfig} routes it,
 * and its entries match llm-client's `HENCH_LOCAL_ONLY_SETTINGS`, which
 * `hench config` and the dashboard use.
 */
const LOCAL_ONLY_SETTINGS = {
  cli: new Set(["claudePath"]),
  claude: new Set(["cli_path", "api_key", "api_endpoint"]),
  llm: { suffixes: [".cli_path", ".api_key", ".api_endpoint", ".apiKeyEnv", ".auth"] },
  hench: new Set(["apiKeyEnv", "claudePath"]),
  web: new Set(["auth", "sidecarGithubReads"]),
  // A binary to run and a download to allow are this machine's choices; in the
  // shared config `bin` is a trust finding and `allowNpx` would opt every clone in.
  graview: new Set(["bin", "allowNpx"]),
  // Whether agent commands run confined is the operator's choice on this
  // machine. hench reads it from the local file and never from a tracked one
  // (resolveSandboxSetting in @n-dx/llm-client), so a clone cannot switch it off.
  sandbox: new Set(["mode", "network"]),
};

/**
 * `llm` settings in {@link LOCAL_ONLY_SETTINGS} whose shared copy is the
 * repository's own choice rather than a stale or leaked one, so writing the
 * local value never removes it from `.n-dx.json`.
 */
const SHARED_COPY_KEPT_SUFFIXES = [".auth"];

/**
 * Other {@link LOCAL_ONLY_SETTINGS} entries, by section, whose shared copy is
 * likewise the repository's own choice and stays when the local value is
 * written. The dashboard's writer leaves it too.
 */
const SHARED_COPY_KEPT_SETTINGS = { web: new Set(["sidecarGithubReads"]) };

/**
 * The value a package config file keeps for each of its settings in
 * {@link LOCAL_ONLY_SETTINGS}, so the checkout's own config names nothing the
 * trust review reads as credential routing or a binary to run. `undefined`
 * means the key is removed from the file (claudePath is optional). Mirrors
 * hench's `DEFAULT_HENCH_CONFIG()`; core imports no package.
 */
const PACKAGE_LOCAL_ONLY_VALUES = { hench: { apiKeyEnv: "ANTHROPIC_API_KEY", claudePath: undefined } };

/** Setting-path leaf that marks a secret, for the shared-file scan. */
const SECRET_SETTING_LEAF = "api_key";

/**
 * The per-package config files, named by the {@link Layout} field that holds
 * each package's state directory rather than by the directory itself — `.rex`
 * is one layout's answer, and a config read that assumed it would report a
 * `.ndx/` project as uninitialized.
 */
const PACKAGES = {
  rex: { layoutField: "rexDir", file: "config.json" },
  hench: { layoutField: "henchDir", file: "config.json" },
  sourcevision: { layoutField: "sourcevisionDir", file: "manifest.json" },
};

/**
 * Path to a package's own config file inside a project.
 *
 * @param {string} dir  Project root.
 * @param {keyof typeof PACKAGES} pkg
 * @returns {string}
 */
function packageConfigPath(dir, pkg) {
  const meta = PACKAGES[pkg];
  return join(resolveLayout(dir)[meta.layoutField], meta.file);
}

/**
 * Sections stored in .n-dx.json rather than package config files.
 * These are cross-cutting settings that apply to all packages.
 */
const PROJECT_SECTIONS = new Set([
  "claude",
  "cli",
  "llm",
  "web",
  "features",
  "sourcevision",
  "selfHeal",
  // The Graview projection's settings (`graview.bin`, `graview.allowNpx`, …),
  // read by packages/graview/src/graview-bin.ts.
  "graview",
  // Settings every n-dx agent shares (`agent.promptFile`, the agent prompt
  // file's location), read by packages/llm-client/src/agent-prompt.ts.
  "agent",
  // The OS sandbox for agent commands (`sandbox.mode`, `sandbox.network`),
  // machine-local only; read by packages/llm-client/src/sandbox.ts.
  "sandbox",
  // Per-extension sections, `extensions.<name>`. Unlike the others it is also
  // read from the user config and set through its own handler (see
  // "Extension config sections" below).
  "extensions",
]);

/**
 * Valid values for the top-level `language` field in .n-dx.json.
 * "auto" (or omitting the field) triggers marker-based detection.
 */
const VALID_LANGUAGES = new Set(["typescript", "javascript", "go", "swift", "python", "csharp", "java", "php", "auto"]);

/**
 * Regex matching integer or simple decimal strings (positive or negative).
 * Intentionally strict: rejects multi-dot strings like "1.2.3" so version
 * strings are left as strings.
 */
const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;

// ── Helpers ──────────────────────────────────────────────────────────────────

async function fileExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function loadJSON(path) {
  const raw = await readFile(path, "utf-8");
  return JSON.parse(raw);
}

async function loadOptionalJSON(path) {
  if (!(await fileExists(path))) return {};
  try {
    return await loadJSON(path);
  } catch {
    return {};
  }
}

/**
 * Write `data` as JSON. With `ownerOnly`, the file is created owner-readable
 * from its first byte: the content goes to a sibling temp file opened with
 * mode 0600 and is renamed into place, so there is no window in which the
 * file exists at the default umask, and a reader never sees a partial file.
 * (Node's `writeFile` applies `mode` only when it creates the file, which is
 * why the temp file — always new — is the one that carries it.)
 */
async function saveJSON(path, data, { ownerOnly = false } = {}) {
  const text = JSON.stringify(data, null, 2) + "\n";
  if (!ownerOnly) {
    await writeFile(path, text, "utf-8");
    return;
  }
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, text, { encoding: "utf-8", mode: 0o600 });
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Save a project config file, restricted to its owner when it is the local
 * file or contains sensitive data like API keys. Otherwise uses standard
 * permissions.
 *
 * Restriction is attempted AND verified (see file-permissions.js): on Windows a
 * bare `chmod(path, 0o600)` changes nothing about who can read the file, so a
 * silent chmod would have left the key exposed while appearing to protect it.
 * When verification fails the user is told, because a false assurance about an
 * API key is worse than a stated limitation. The POSIX mode is already set
 * by the write itself (see saveJSON); this pass is what covers Windows and
 * what verifies.
 *
 * @param {string} path
 * @param {object} data
 * @param {{ ownerOnly?: boolean }} [options]  `ownerOnly` for the machine-local
 *   file, which is never shared whatever it holds.
 */
async function saveProjectJSON(path, data, { ownerOnly = false } = {}) {
  const hasSensitiveData =
    (data?.claude?.api_key && typeof data.claude.api_key === "string") ||
    (data?.llm?.claude?.api_key &&
      typeof data.llm.claude.api_key === "string") ||
    (data?.llm?.codex?.api_key && typeof data.llm.codex.api_key === "string") ||
    (data?.llm?.google?.api_key && typeof data.llm.google.api_key === "string");
  await saveJSON(path, data, { ownerOnly: ownerOnly || Boolean(hasSensitiveData) });
  if (!hasSensitiveData) return;

  const result = await restrictFileToOwner(path);
  const warning = describeUnrestrictedFile(path, result);
  if (warning) process.stderr.write(`${warning}\n`);
}

/**
 * Start a write n-dx makes to its own config files, so the next `ndx work`
 * does not take it for a write a process outliving the last run made. Only
 * a file that still matched the last run's record when the write began is
 * moved forward (`@n-dx/llm-client` protected-config-record). `files` are
 * absolute; omitted, every file the record names counts. Never throws: a
 * record that cannot be updated leaves the next run to flag the write.
 *
 * @param {string} dir  Project root.
 * @param {string[]} [files]
 * @returns {Promise<{ finish(): void }>}
 */
export async function beginOwnConfigWrite(dir, files) {
  let own;
  try {
    const { beginOwnConfigWrite: begin } = await import("@n-dx/llm-client");
    own = begin(dir, files);
  } catch {
    return { finish() {} };
  }
  return {
    finish() {
      try {
        own.finish();
      } catch {
        // The write itself landed; the next run asks the user to review it.
      }
    },
  };
}

/** How often `ndx config` checks whether the run holding the config has let go. */
const CONFIG_RUN_POLL_MS = 1000;

/**
 * Wait while a run holds n-dx's config (its hold file under
 * `<ndx home>/config-runs/`), so a save lands after the run instead of where its backstop
 * reverts it and fails the run. Says once what it waits for, naming the hold
 * file. A hold whose process has exited, or that its run has not touched for
 * two minutes, is ignored, so a killed run never blocks a save for long.
 * Nothing is queued on disk: the save stays in this process until it runs.
 *
 * @param {string} dir  Project root.
 * @param {{ pollMs?: number }} [options]
 * @returns {Promise<void>}
 */
export async function waitForConfigRun(dir, { pollMs = CONFIG_RUN_POLL_MS } = {}) {
  let holder;
  try {
    ({ configRunHolder: holder } = await import("@n-dx/llm-client"));
  } catch {
    return;
  }
  const say = sayOnceWhileHeld();
  for (let hold = holder(dir); hold; hold = holder(dir)) {
    say(hold);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** A function that says, once, what a save waits for. */
function sayOnceWhileHeld() {
  let said = false;
  return (hold) => {
    if (said) return;
    said = true;
    console.error(
      `A run (pid ${hold.pid}) holds n-dx's config; this save waits for it to end, ` +
      "or the run's backstop would revert it. Ctrl-C cancels the save. " +
      `If no run is in progress, remove ${hold.path}.`,
    );
  };
}

/** Errors that mean ndx home cannot hold the write lock, rather than that the save failed. */
const UNWRITABLE_HOME_CODES = new Set(["EACCES", "EPERM", "EROFS", "ENOSPC"]);

/**
 * Make `write`, an n-dx save to its own config `files` (absolute), once no
 * run holds the config, and record it as n-dx's own. The hold is checked and
 * the save made under the config write lock a starting run takes for its hold
 * and snapshot (`@n-dx/llm-client` writeConfigWhenFree), so under
 * `ndx work --loop` a save that wakes between two tasks lands before the next
 * task's snapshot rather than after it. `write` must not prompt: a run cannot
 * start while the lock is held.
 *
 * When the lock cannot be taken because ndx home is not writable, the save is
 * made without it, after a warning.
 *
 * @template T
 * @param {string} dir  Project root.
 * @param {string[]} files
 * @param {() => Promise<T> | T} write
 * @returns {Promise<T>}
 */
export async function writeOwnConfigWhenFree(dir, files, write) {
  let api;
  try {
    api = await import("@n-dx/llm-client");
  } catch {
    return write();
  }
  let started = false;
  try {
    return await api.writeConfigWhenFree(dir, files, () => {
      started = true;
      return write();
    }, { pollMs: CONFIG_RUN_POLL_MS, onWait: sayOnceWhileHeld() });
  } catch (err) {
    if (started || !UNWRITABLE_HOME_CODES.has(err?.code)) throw err;
    console.error(
      `Could not take n-dx's config write lock (${err.code}); saving without it. ` +
      "A run starting at this moment could revert the save.",
    );
    return write();
  }
}

/**
 * Check, before an API key is written to a project file, that git will not
 * commit it. Returns an error message when the file is tracked (the key would
 * land in the next commit) and a warning when it is merely not ignored; null
 * when it is ignored or when `dir` is not in a git repository at all.
 *
 * `ndx init` adds the local file to `.gitignore` once, but the line can be
 * removed, the file can be force-added, or the project can have been set up
 * without init — so the question is asked again at the moment it matters.
 *
 * @param {string} dir   Project root.
 * @param {string} path  The file about to receive the key.
 * @returns {{ error: string } | { warning: string } | null}
 */
function describeKeyFileExposure(dir, path) {
  const relPath = relative(dir, path);
  const status = gitIgnoreStatus(relPath, dir);
  if (status !== "not-ignored") return null;
  if (isGitTracked(relPath, dir)) {
    return {
      error:
        `Refusing to write an API key to ${relPath}: the file is tracked by git, so the key would be committed.\n` +
        `  Untrack it first (git rm --cached ${relPath}), add it to .gitignore, then retry.`,
    };
  }
  return {
    warning:
      `Warning: ${relPath} is not ignored by git. The API key written to it could be committed.\n` +
      `  Add ${relPath} to .gitignore.`,
  };
}

/**
 * Deep merge source into target. Source values take precedence.
 * Arrays are replaced (not concatenated). Objects are recursively merged.
 *
 * Keys in {@link FORBIDDEN_SETTING_SEGMENTS} are dropped from both sides.
 * `JSON.parse` makes a literal `"__proto__"` key in `.n-dx.json` an own
 * property, and assigning it on a fresh object sets the result's prototype
 * instead of a key — so a config file could hand every later reader a
 * `polluted` field it never wrote. None of the three names is a setting.
 */
function deepMerge(target, source) {
  const result = {};
  for (const key of Object.keys(target)) {
    if (!FORBIDDEN_SETTING_SEGMENTS.has(key)) result[key] = target[key];
  }
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_SETTING_SEGMENTS.has(key)) continue;
    const srcVal = source[key];
    const tgtVal = result[key];
    if (
      srcVal !== null &&
      typeof srcVal === "object" &&
      !Array.isArray(srcVal) &&
      tgtVal !== null &&
      typeof tgtVal === "object" &&
      !Array.isArray(tgtVal)
    ) {
      result[key] = deepMerge(tgtVal, srcVal);
    } else {
      result[key] = srcVal;
    }
  }
  return result;
}

/**
 * Load the project-level .n-dx.json config from the project root.
 * Returns an empty object if the file doesn't exist or is invalid.
 */
async function loadProjectConfigFile(dir, which) {
  return loadOptionalJSON(projectConfigPath(dir, which));
}

async function loadProjectConfigLayers(dir) {
  const shared = await loadProjectConfigFile(dir, PROJECT_CONFIG_FILE);
  const local = await loadProjectConfigFile(dir, LOCAL_CONFIG_FILE);
  return {
    shared,
    local,
    merged: deepMerge(shared, local),
  };
}

export async function loadProjectConfig(dir) {
  const { merged } = await loadProjectConfigLayers(dir);
  return merged;
}

/**
 * Warn about root config files a `.ndx/` project never reads.
 *
 * On the `.ndx/` layout the project config is `.ndx/config.json` and
 * `.ndx/config.local.json`; a `.n-dx.json` or `.n-dx.local.json` left at the
 * root (written by hand, by a script that predates the layout, or copied from
 * another checkout) is ignored without a word, so a setting such as
 * `cli.timeouts.analyze: 0` simply never applies. This names each ignored file
 * and its top-level sections — never values, which may be secrets — and says
 * where they belong. It does not read the file as a fallback: two files that
 * can both hold a setting would make "which one won" a question every reader
 * has to answer.
 *
 * @param {string} dir  Project root.
 * @returns {string | null} The warning, or null when nothing is ignored.
 */
export function ignoredRootConfigWarning(dir) {
  const layout = resolveLayout(dir);
  if (layout.mode !== "ndx") return null;
  const legacy = resolveLayout(dir, { mode: "legacy" });
  const lines = [];
  for (const [file, target] of [
    [legacy.configFile, layout.configFile],
    [legacy.localConfigFile, layout.localConfigFile],
  ]) {
    if (!existsSync(file)) continue;
    let sections = "";
    try {
      const data = JSON.parse(readFileSync(file, "utf-8"));
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const keys = Object.keys(data).filter((k) => !FORBIDDEN_SETTING_SEGMENTS.has(k));
        if (keys.length > 0) sections = ` (sections: ${keys.join(", ")})`;
      }
    } catch {
      // Unparseable: still ignored, still worth naming.
    }
    lines.push(
      `Warning: ${relativeToRoot(legacy, file)} is ignored${sections}. ` +
        `This project keeps its config in ${relativeToRoot(layout, target)}; ` +
        `move the settings there (or set them with \`ndx config\`) and delete ${relativeToRoot(legacy, file)}.`,
    );
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/**
 * Load the merged project config, reporting files that exist but cannot be
 * read or parsed instead of treating them as empty.
 *
 * `loadProjectConfig` reads an unparseable file as `{}`, so a gate built on it
 * cannot tell "not configured" from "configured, but broken" and passes when a
 * trailing comma hides its rules. A gate reads through this instead and fails
 * on `errors`. Each error names the file root-relative and gives the reason.
 *
 * @returns {Promise<{ config: object, errors: string[] }>}
 */
export async function loadProjectConfigStrict(dir) {
  const errors = [];
  const layers = [];
  for (const which of [PROJECT_CONFIG_FILE, LOCAL_CONFIG_FILE]) {
    const path = projectConfigPath(dir, which);
    if (!(await fileExists(path))) continue;
    let data;
    try {
      data = await loadJSON(path);
    } catch (err) {
      errors.push(`${projectConfigLabel(dir, which)}: cannot be read as JSON: ${err.message}`);
      continue;
    }
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      errors.push(`${projectConfigLabel(dir, which)}: must hold a JSON object, found ${JSON.stringify(data)}`);
      continue;
    }
    layers.push(data);
  }
  return { config: layers.reduce((merged, layer) => deepMerge(merged, layer), {}), errors };
}

/**
 * Known config paths whose values must be finite numbers.
 * Used by repairProjectConfig() to re-type string values that should have
 * been stored as numbers (e.g. from first-time sets before coerceValue
 * auto-detected numeric strings).
 *
 * Paths may use "*" as a final segment to match any key under an object.
 */
const NUMERIC_CONFIG_PATHS = [
  "cli.timeoutMs",
  "cli.timeouts.*",
  "web.port",
];

/**
 * In-place: coerce string numeric values at known-numeric paths to numbers.
 * Returns a list of { path, from, to } entries describing each repair.
 */
function applyNumericRepairs(obj) {
  const repairs = [];
  for (const path of NUMERIC_CONFIG_PATHS) {
    const parts = path.split(".");
    const leaf = parts[parts.length - 1];
    const parent = getByPath(obj, parts.slice(0, -1).join("."));
    if (parent == null || typeof parent !== "object") continue;

    const entries = leaf === "*" ? Object.keys(parent) : [leaf];
    for (const key of entries) {
      const value = parent[key];
      if (typeof value !== "string") continue;
      if (!NUMERIC_STRING_RE.test(value)) continue;
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      const displayPath = leaf === "*"
        ? `${parts.slice(0, -1).join(".")}.${key}`
        : path;
      parent[key] = n;
      repairs.push({ path: displayPath, from: value, to: n });
    }
  }
  return repairs;
}

/**
 * Scan the project-level .n-dx.json for values stored with the wrong JSON
 * type (typically: numbers stored as strings by old write paths) and repair
 * them in place. Only rewrites the file when repairs are found.
 *
 * Returns { repairs } — a list of { path, from, to } entries. An empty list
 * means the config was already well-typed (or was missing).
 */
export async function repairProjectConfig(dir) {
  const configPath = projectConfigPath(dir, PROJECT_CONFIG_FILE);
  const current = await loadProjectConfigFile(dir, PROJECT_CONFIG_FILE);
  if (!current || Object.keys(current).length === 0) {
    return { repairs: [] };
  }
  const repairs = applyNumericRepairs(current);
  if (repairs.length > 0) {
    await saveProjectJSON(configPath, current);
  }
  return { repairs };
}

function isLocalProjectSetting(pkg, settingPath) {
  const rule = LOCAL_ONLY_SETTINGS[pkg];
  if (!rule) return false;
  if (rule instanceof Set) return rule.has(settingPath);
  return rule.suffixes.some((suffix) => settingPath.endsWith(suffix));
}

/**
 * Find API keys stored in the shared `.n-dx.json`.
 *
 * Returns dotted keys in the same `section.path` form `ndx config` accepts
 * (e.g. `llm.claude.api_key`), so the warning can tell the user exactly what
 * to re-run. Only the shared file is scanned — that is the one that gets
 * committed. Missing or unparseable file yields an empty list.
 *
 * @param {string} dir Project root.
 * @returns {Promise<string[]>}
 */
export async function findSharedSecrets(dir) {
  const shared = await loadProjectConfigFile(dir, PROJECT_CONFIG_FILE);
  const found = [];
  const walk = (node, path) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    for (const [key, value] of Object.entries(node)) {
      const here = path ? `${path}.${key}` : key;
      if (key === SECRET_SETTING_LEAF && typeof value === "string" && value.length > 0) {
        found.push(here);
      } else {
        walk(value, here);
      }
    }
  };
  walk(shared, "");
  return found;
}

/**
 * Format the stderr warning for keys that `findSharedSecrets` found.
 *
 * @param {string[]} keys
 * @param {string} dir  Project root — the warning names both files, and which
 *   paths those are is the layout's answer.
 * @returns {string[]} Lines, empty when there is nothing to warn about.
 */
export function formatSharedSecretsWarning(keys, dir) {
  if (keys.length === 0) return [];
  const shared = projectConfigLabel(dir, PROJECT_CONFIG_FILE);
  const local = projectConfigLabel(dir, LOCAL_CONFIG_FILE);
  return [
    `Warning: ${shared} contains ${keys.length === 1 ? "an API key" : "API keys"} (${keys.join(", ")}).`,
    `  That file is meant to be committed. Keys belong in ${local}, which is gitignored.`,
    `  Fix: re-run \`ndx config <key> <value>\` for each key above — it is written to ${local}`,
    `  and removed from ${shared}. If ${shared} was ever committed, rotate the key.`,
  ];
}

/**
 * Load the local .n-dx.local.json config from the project root.
 * Returns an empty object if the file doesn't exist or is invalid.
 * Missing file is a silent no-op.
 */
async function loadLocalConfig(dir) {
  const configPath = projectConfigPath(dir, LOCAL_CONFIG_FILE);
  if (!(await fileExists(configPath))) return {};
  try {
    return await loadJSON(configPath);
  } catch {
    return {};
  }
}

/**
 * Load the effective project config: .n-dx.json deep-merged with
 * .n-dx.local.json (local wins).
 */
async function loadEffectiveProjectConfig(dir) {
  const projectConfig = await loadProjectConfig(dir);
  const localConfig = await loadLocalConfig(dir);
  if (Object.keys(localConfig).length === 0) return projectConfig;
  if (Object.keys(projectConfig).length === 0) return localConfig;
  return deepMerge(projectConfig, localConfig);
}

/**
 * Sections under `llm` that hold a flat map keyed by task class.
 *
 * Task classes contain dots (`agent.execute`, `prd.rename`), and so does the
 * config path syntax — so `llm.routes.agent.execute` must set the single key
 * `"agent.execute"` in a flat `routes` object, not nest `{agent: {execute}}`.
 * Nesting would write config that {@link loadLLMConfig}'s flat-map extractor
 * silently ignores, so the setting would appear to work and do nothing.
 */
const LLM_FLAT_MAP_SECTIONS = ["routes.", "effort."];

/**
 * Path segments that walk off the config object and onto `Object.prototype`.
 * `ndx config llm.__proto__.polluted x` followed `configs.llm["__proto__"]`
 * and assigned on every object in the process; the write is not persisted
 * (JSON.stringify skips the prototype), but nothing in this file should be
 * able to reach it. Inlined rather than imported from hench or web: config.js
 * is orchestration-tier and imports from no package.
 */
const FORBIDDEN_SETTING_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Split a section-relative setting path into object keys.
 *
 * Identical to `path.split(".")` except inside the flat-map sections above,
 * where everything after the section name is one literal key.
 *
 * Throws on a segment in {@link FORBIDDEN_SETTING_SEGMENTS}, so both
 * `getByPath` and `setByPath` refuse before touching the object.
 *
 * @param {string} settingPath Path within the section (no package prefix).
 * @param {string} [pkg] Owning section, when known.
 * @returns {string[]}
 */
function splitSettingPath(settingPath, pkg) {
  let parts;
  if (pkg === "llm") {
    for (const prefix of LLM_FLAT_MAP_SECTIONS) {
      if (settingPath.startsWith(prefix) && settingPath.length > prefix.length) {
        parts = [prefix.slice(0, -1), settingPath.slice(prefix.length)];
        break;
      }
    }
  }
  parts ??= settingPath.split(".");
  for (const part of parts) {
    if (FORBIDDEN_SETTING_SEGMENTS.has(part)) {
      throw new Error(
        `Invalid key "${settingPath}": "${part}" is a reserved object property, not a setting.`,
      );
    }
  }
  return parts;
}

/**
 * Get a nested value from an object by dot-separated path.
 * Returns undefined if any segment is missing.
 */
function getByPath(obj, path, pkg) {
  const parts = splitSettingPath(path, pkg);
  let current = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[part];
  }
  return current;
}

/**
 * Set a nested value in an object by dot-separated path.
 * Creates intermediate objects as needed.
 */
function setByPath(obj, path, value, pkg) {
  const parts = splitSettingPath(path, pkg);
  let current = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (current[part] == null || typeof current[part] !== "object") {
      current[part] = {};
    }
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
}

/**
 * Coerce a string value to the appropriate JS type based on the existing value.
 * - If existing is a number, parse as number
 * - If existing is a boolean, parse as boolean
 * - If existing is an array, split on commas
 * - If existing is undefined/null, auto-detect: numeric-shaped strings become
 *   numbers, "true"/"false" become booleans, anything else stays a string.
 *   This ensures first-time sets of numeric keys (e.g. cli.timeouts.work) are
 *   stored with the correct JSON type instead of as a string.
 * - Otherwise keep as string
 */
function coerceValue(newValue, existingValue) {
  if (existingValue === undefined || existingValue === null) {
    if (typeof newValue === "string") {
      if (NUMERIC_STRING_RE.test(newValue)) {
        const n = Number(newValue);
        if (Number.isFinite(n)) return n;
      }
      if (newValue === "true") return true;
      if (newValue === "false") return false;
    }
    return newValue;
  }
  if (typeof existingValue === "number") {
    const n = Number(newValue);
    if (isNaN(n)) {
      throw new Error(`Expected a number, got "${newValue}"`);
    }
    return n;
  }
  if (typeof existingValue === "boolean") {
    if (newValue === "true") return true;
    if (newValue === "false") return false;
    throw new Error(`Expected "true" or "false", got "${newValue}"`);
  }
  if (Array.isArray(existingValue)) {
    return newValue.split(",").map((s) => s.trim());
  }
  return newValue;
}

/**
 * Settings that are strings whatever they look like. `coerceValue` turns a
 * numeric-shaped first-time value into a number, which is right for a port
 * and wrong for a host: `ndx config llm.local.host 127.1` would store the
 * number 127.1, and every reader of the URL would then refuse it.
 */
const STRING_SETTINGS = new Set(["llm.local.host", "llm.local.verifier.host", "hench.escalation.model"]);

/**
 * Settings that are numbers whatever the file holds today. `coerceValue` keeps
 * the existing value's type, so a hand-edited `"port": "1234"` would make every
 * later `ndx config llm.local.port <n>` store another string, which the port
 * rule then refuses; the one command the error message points at could never
 * repair the file. A number setting is read as a number regardless.
 */
const NUMBER_SETTINGS = new Set(["llm.local.port", "llm.local.verifier.port", "hench.quickReview.reviews"]);

/**
 * Settings that are booleans whatever the file holds today. `coerceValue`
 * keeps a first-time `yes` as a string, and from then on stores "false" as a
 * string too; hench refuses both, so the command its error points at could
 * never repair the file. A boolean setting takes only `true` or `false`.
 * tests/unit/hench-boolean-settings-parity.test.js holds the hench entries to
 * the boolean fields of hench's config schema.
 */
export const BOOLEAN_SETTINGS = new Set([
  "hench.autoCommit",
  "hench.autonomous",
  "hench.escalation.enabled",
  "hench.git.requireCleanTree",
  "hench.guard.memoryMonitor.enabled",
  "hench.guard.memoryThrottle.enabled",
  "hench.promptAgentToMarkInProgress",
  "hench.promptCache",
  "hench.quickReview.enabled",
  "hench.rollbackOnFailure",
  "hench.selfHeal",
  "hench.skipFullTestGate",
  "hench.testGate.hostSlot",
  "hench.useEventPipeline",
  "hench.useRegistryProvider",
]);

/**
 * `coerceValue`, except that a known string setting is stored as typed, and a
 * known number or boolean setting is read as one whatever the file holds today.
 */
function coerceSettingValue(pkg, settingPath, newValue, existingValue) {
  const key = `${pkg}.${settingPath}`;
  if (STRING_SETTINGS.has(key)) return newValue;
  if (BOOLEAN_SETTINGS.has(key)) {
    if (newValue === "true") return true;
    if (newValue === "false") return false;
    throw new Error(`Expected "true" or "false", got "${newValue}"`);
  }
  if (NUMBER_SETTINGS.has(key)) {
    // A value that is not a number stays as typed, so the refusal quotes it.
    const n = newValue.trim() === "" ? NaN : Number(newValue);
    return Number.isNaN(n) ? newValue : n;
  }
  return coerceValue(newValue, existingValue);
}

// ── Claude config validation ─────────────────────────────────────────────────

/**
 * Whether an executable-bit check is meaningful on this platform.
 *
 * SKIPPED BY DESIGN ON WINDOWS. NTFS has no executable bit, and Node documents
 * `fs.constants.X_OK` as having no effect there — it degrades to `F_OK`.
 * Measured: `access("key.json", X_OK)` SUCCEEDS for a plain JSON file, so the
 * check cannot reject anything and its "Run: chmod +x" hint is nonsense advice
 * on Windows.
 *
 * REJECTED ALTERNATIVE: requiring a PATHEXT extension (.exe/.cmd/.bat). It would
 * reject real binaries — as win-spawn.js documents, pnpm/npm global installs
 * place an extensionless POSIX script beside the `.CMD` shim, and users
 * legitimately point cli_path at either. A validation that rejects valid input is
 * worse than no validation, so existence (F_OK) is the honest limit here and
 * spawn-time diagnostics (diagnoseCliInvocation) cover the rest.
 */
function executableBitIsMeaningful(platform = process.platform) {
  return platform !== "win32";
}

/** Throw, with the chmod hint, when `value` lacks the executable bit (POSIX only). */
async function assertExecutable(value) {
  if (!executableBitIsMeaningful()) return;
  try {
    await access(value, constants.X_OK);
  } catch {
    throw new Error(
      `File is not executable: ${value}\n` + "  Run: chmod +x " + value,
    );
  }
}

/**
 * Validate claude.cli_path: check the file exists and — on POSIX — is executable.
 * Throws with a helpful message on failure.
 */
async function validateCliPath(value) {
  try {
    await access(value, constants.F_OK);
  } catch {
    throw new Error(
      `File not found: ${value}\n` +
        "  Provide an absolute path to the Claude Code CLI binary.",
    );
  }
  await assertExecutable(value);
}

/**
 * Validate llm.codex.cli_path.
 * Accepts either an absolute/relative file path or a binary name on PATH.
 */
async function validateCodexCliPath(value, dir) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("CLI path must be a non-empty string.");
  }

  if (!value.includes("/") && !value.includes("\\")) {
    const probe = await testCliPath(value, dir, LLM_VENDOR.CODEX);
    if (!probe.ok) {
      throw new Error(
        `Command not found or not runnable: ${value}\n` +
          "  Install Codex CLI or set an absolute path with:\n" +
          "  n-dx config llm.codex.cli_path /path/to/codex",
      );
    }
    return;
  }

  try {
    await access(value, constants.F_OK);
  } catch {
    throw new Error(
      `File not found: ${value}\n` +
        "  Provide an absolute path to the Codex CLI binary.",
    );
  }

  await assertExecutable(value);
}

/**
 * Validate claude.api_key: check the format matches the Anthropic key pattern.
 * Throws with a helpful message on failure.
 */
function validateApiKey(value) {
  if (typeof value !== "string" || !value.startsWith("sk-ant-")) {
    throw new Error(
      `Invalid API key format. Anthropic keys start with "sk-ant-".\n` +
        "  Get your key at: https://console.anthropic.com/settings/keys",
    );
  }
}

/**
 * Test that an Anthropic API key works by making a lightweight API call.
 * Returns { ok: true } on success, { ok: false, error: string } on failure.
 *
 * @param apiKey  The API key to test
 * @param endpoint  Optional custom API endpoint (default: https://api.anthropic.com)
 * @param model  Optional model override for the test call
 */
async function testApiConnection(apiKey, endpoint, model) {
  try {
    const baseUrl = (endpoint || "https://api.anthropic.com").replace(
      /\/+$/,
      "",
    );
    const res = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: model || "claude-sonnet-5-6",
        max_tokens: 1,
        messages: [{ role: "user", content: "hi" }],
      }),
    });

    if (res.ok) {
      return { ok: true };
    }

    const body = await res.json().catch(() => ({}));
    const msg = body?.error?.message || `HTTP ${res.status}`;

    if (res.status === 401) {
      return { ok: false, error: `Authentication failed: ${msg}` };
    }
    if (res.status === 403) {
      return { ok: false, error: `Permission denied: ${msg}` };
    }
    // 400 with "credit balance is too low" still means the key is valid
    if (res.status === 400 && msg.includes("credit")) {
      return { ok: true };
    }
    // Overloaded / rate-limited — key is valid
    if (res.status === 429 || res.status === 529) {
      return { ok: true };
    }
    return { ok: false, error: msg };
  } catch (err) {
    return { ok: false, error: `Connection failed: ${err.message}` };
  }
}

/**
 * Validate llm.google.api_key: check the format matches the Google AI key pattern.
 * Google API keys start with "AIza" and are at least 30 characters.
 * Throws with a helpful message on failure.
 *
 * Exported for unit testing; internal use also via LLM_VALIDATORS.
 */
export function validateGoogleApiKey(value) {
  if (typeof value !== "string" || !isValidGoogleApiKeyFormat(value)) {
    throw new Error(
      `Invalid API key format. Google AI keys start with "AIza" or "AQ" and are at least 30 characters.\n` +
        "  Get your key at: https://aistudio.google.com/apikey",
    );
  }
}

/**
 * Check whether a string matches the expected Google AI / Gemini API key format.
 *
 * Google issues keys with two prefixes: the legacy "AIza" prefix and the newer
 * "AQ" prefix. Both are at least 30 characters.
 *
 * @param {string} value
 * @returns {boolean}
 */
function isValidGoogleApiKeyFormat(value) {
  return (
    typeof value === "string" &&
    (value.startsWith("AIza") || value.startsWith("AQ")) &&
    value.length >= 30
  );
}

/**
 * Run a lightweight preflight call to the Gemini API to validate the API key.
 *
 * Reads the API key through llm-client's `resolveVendorKey`: `api_key`, then
 * the variable `apiKeyEnv` names (default GEMINI_API_KEY), then the per-user
 * credential store. The settings come from llm-client's
 * `loadLLMConfig`, not the raw merged config: `apiKeyEnv` picks which variable
 * is sent, and a shared `.n-dx.json` may choose it only once the repository is
 * trusted (llm-client `credential-routing.ts`).
 * Returns { ok: true } on success, or { ok: false, detail, errorCode } on
 * failure; a missing key's result names the variable consulted in `apiKeyEnv`.
 *
 * Test bypass: set NDX_TEST_GOOGLE_PREFLIGHT=ok to skip the HTTP call (for integration
 * tests that cannot make real Gemini API requests).
 *
 * @param {string} dir  Project directory
 * @returns {Promise<{ ok: boolean, vendor: "google", apiKeyEnv?: string, detail?: string, errorCode?: string }>}
 */
async function runGoogleApiPreflight(dir) {
  // Test bypass: allows integration tests to simulate successful auth without HTTP
  if (process.env.NDX_TEST_GOOGLE_PREFLIGHT === "ok") {
    return { ok: true, vendor: LLM_VENDOR.GOOGLE };
  }

  const { loadLLMConfig, resolveVendorKey, vendorKeyEnv } = await import("@n-dx/llm-client");
  const llmConfig = await loadLLMConfig(dir);
  const apiKeyEnvVar = vendorKeyEnv(LLM_VENDOR.GOOGLE, llmConfig);
  const apiKey = resolveVendorKey(LLM_VENDOR.GOOGLE, llmConfig)?.value;

  if (!apiKey) {
    return {
      ok: false,
      vendor: LLM_VENDOR.GOOGLE,
      apiKeyEnv: apiKeyEnvVar,
      detail:
        `No API key found. Export ${apiKeyEnvVar} or store the key with: ndx config credentials.google`,
      errorCode: "NDX_GOOGLE_PREFLIGHT_NO_KEY",
    };
  }

  if (!isValidGoogleApiKeyFormat(apiKey)) {
    return {
      ok: false,
      vendor: LLM_VENDOR.GOOGLE,
      detail: `API key format is invalid. Google AI keys start with "AIza" or "AQ" and are at least 30 characters.`,
      errorCode: "NDX_GOOGLE_PREFLIGHT_INVALID_KEY_FORMAT",
    };
  }

  // Lightweight live call: list models (pageSize=1 minimises response size)
  try {
    // Send the key in the x-goog-api-key header, not the URL query string, so it
    // is not captured by proxies or egress logs. Matches google-api-provider.ts.
    const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1`;
    const resp = await fetch(url, {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(15000),
    });
    if (resp.ok) {
      return { ok: true, vendor: LLM_VENDOR.GOOGLE };
    }
    let detail;
    if (resp.status === 400) {
      detail = "API key is invalid or malformed.";
    } else if (resp.status === 403) {
      detail = "API key is not authorised for the Generative Language API. Ensure the API is enabled in your Google Cloud project.";
    } else {
      detail = `Gemini API returned HTTP ${resp.status}.`;
    }
    return {
      ok: false,
      vendor: LLM_VENDOR.GOOGLE,
      detail,
      errorCode: (resp.status === 400 || resp.status === 403)
        ? "NDX_GOOGLE_PREFLIGHT_AUTH_FAILED"
        : "NDX_GOOGLE_PREFLIGHT_HTTP_ERROR",
      statusCode: resp.status,
    };
  } catch (err) {
    return {
      ok: false,
      vendor: LLM_VENDOR.GOOGLE,
      detail: err?.message || "Failed to connect to the Gemini API.",
      errorCode: "NDX_GOOGLE_PREFLIGHT_CONNECT_ERROR",
    };
  }
}

/**
 * Check reachability of a local LM Studio (or compatible) server.
 */
async function runLocalApiPreflight(llmConfig) {
  const host = llmConfig?.local?.host || "localhost";
  const port = llmConfig?.local?.port || 1234;
  const baseUrl = `http://${host}:${port}/v1`;

  try {
    const resp = await fetch(`${baseUrl}/models`, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      return { ok: true, vendor: LLM_VENDOR.LOCAL };
    }
    return {
      ok: false,
      vendor: LLM_VENDOR.LOCAL,
      detail: `Local server at ${baseUrl} returned HTTP ${resp.status}. Ensure LM Studio (or your local server) is running.`,
      errorCode: "NDX_LOCAL_PREFLIGHT_HTTP_ERROR",
    };
  } catch (err) {
    return {
      ok: false,
      vendor: LLM_VENDOR.LOCAL,
      detail: `Cannot connect to local server at ${baseUrl}. ` +
        `Start LM Studio and enable "Local Server" in the Developer tab, then try again.`,
      errorCode: "NDX_LOCAL_PREFLIGHT_CONNECT_ERROR",
    };
  }
}

/**
 * Validate claude.api_endpoint: check the URL is well-formed.
 * Throws with a helpful message on failure.
 */
function validateApiEndpoint(value) {
  if (typeof value !== "string") {
    throw new Error("API endpoint must be a string URL.");
  }
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new Error(
        `Invalid protocol "${url.protocol}". Use http:// or https://.`,
      );
    }
  } catch (err) {
    if (err.message.startsWith("Invalid protocol")) throw err;
    throw new Error(
      `Invalid URL: "${value}"\n` +
        "  Provide a valid HTTP(S) URL (e.g., https://api.anthropic.com).",
    );
  }
}

/**
 * Validate claude.model: check the model name is non-empty and looks reasonable.
 * Throws with a helpful message on failure.
 */
function validateModel(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Model name must be a non-empty string.");
  }
  // Warn-level: allow any string but hint at common patterns
}

/**
 * Validate llm.google.model: must be a non-empty string starting with "gemini-".
 *
 * Gemini model IDs all start with "gemini-" (e.g. "gemini-4-carbon",
 * "gemini-4-hydrogen"). IDs from other vendors (e.g. "gpt-6.1-sol", "claude-sonnet-*")
 * are rejected immediately.
 *
 * Canonical known models (from @n-dx/llm-client GOOGLE_MODELS):
 *   gemini-3.5-flash-lite  (light tier)
 *   gemini-4-hydrogen      (standard tier)
 *   gemini-4-carbon        (heavy tier)
 *
 * This list will grow as Google releases new models. The prefix check ("gemini-")
 * allows unknown future models while still catching clearly wrong values.
 */
function validateGeminiModelField(value, fieldKey) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(
      `Invalid value for llm.google.${fieldKey}: model ID must be a non-empty string.\n` +
        "  Known models: gemini-3.5-flash-lite (light), gemini-4-hydrogen (standard), gemini-4-carbon (heavy)",
    );
  }
  if (!value.startsWith("gemini-")) {
    throw new Error(
      `Invalid value for llm.google.${fieldKey}: "${value}" is not a Gemini model ID.\n` +
        '  Gemini model IDs must start with "gemini-" (e.g. "gemini-4-carbon", "gemini-4-hydrogen").\n' +
        "  Known models: gemini-3.5-flash-lite (light), gemini-4-hydrogen (standard), gemini-4-carbon (heavy)",
    );
  }
}

function validateGoogleModel(value) {
  validateGeminiModelField(value, "model");
}

/**
 * Validate llm.google.lightModel: a Gemini model ID used for light-tier tasks
 * (analysis, classification). Same rules as llm.google.model.
 */
function validateGoogleLightModel(value) {
  validateGeminiModelField(value, "lightModel");
}

/**
 * Validate llm.google.apiKeyEnv: must be a non-empty string.
 * This is the name of the environment variable that holds the Google API key.
 */
function validateGoogleApiKeyEnv(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(
      "llm.google.apiKeyEnv must be a non-empty string (environment variable name).\n" +
        "  Example: n-dx config llm.google.apiKeyEnv MY_GOOGLE_API_KEY",
    );
  }
}


/**
 * Validate CLI path by trying to run `<binary> --version`, with the vendor's
 * filtered environment ({@link loadVendorCliEnv}), never the whole parent one.
 * Under `auth api` it resolves no key ({@link vendorEnvConfig}).
 * Returns { ok, version?, error? }.
 */
async function testCliPath(cliPath, dir, vendor) {
  const env = await loadVendorCheckEnv(dir, vendor, { versionProbe: true });
  try {
    const output = execFileSyncCli(cliPath, ["--version"], {
      encoding: "utf-8",
      timeout: 10000,
      stdio: "pipe",
      env,
    });
    return { ok: true, version: output.trim() };
  } catch (err) {
    return {
      ok: false,
      error:
        err.code === "ENOENT"
          ? `File not found: ${cliPath}`
          : `Failed to run: ${err.message}`,
    };
  }
}

/**
 * Default global CLI timeout in milliseconds (30 minutes).
 * A copy of cli-timeout.js's DEFAULT_TIMEOUT_MS, which config.js may not import
 * (tests/e2e/domain-isolation.test.js); exported so
 * tests/unit/cli-timeout-default-parity.test.js can pin the two equal.
 */
export const CLI_TIMEOUT_DEFAULT_MS = 1800000;

/**
 * Known CLI timeout keys and their default values.
 * Used by handleGet to show defaults for unset keys.
 */
const CLI_TIMEOUT_DEFAULTS = {
  timeoutMs: CLI_TIMEOUT_DEFAULT_MS,
};

/**
 * Environment additions that carry BETA experimental settings into spawned CLIs.
 *
 * Returns `{}` unless a flag is explicitly enabled, so the common case leaves a
 * child's environment untouched.
 *
 * This translation belongs to the orchestration tier: the foundation code that
 * acts on the flag (llm-client's `exec`) must not read `.n-dx.json` itself, and a
 * sub-CLI runs in its own process where an in-memory option could not reach it.
 * Kept as a pure function so the decision is testable without spawning anything.
 *
 * `experimental.posixFreezeTreeKill` must be boolean `true`. A truthy string does
 * NOT enable it: an experimental default-off switch should require a deliberate
 * value, and `ndx config` coerces "true" to a boolean anyway.
 *
 * @param {Record<string, unknown>} [projectConfig] Merged project config.
 * @returns {Record<string, string>} Env fragment to spread over a child's env.
 */
export function experimentalEnv(projectConfig) {
  const experimental = projectConfig?.experimental;
  if (experimental?.posixFreezeTreeKill === true) {
    return { NDX_POSIX_FREEZE_KILL: "1" };
  }
  return {};
}

/**
 * Validate a CLI timeout value: must be a non-negative finite number.
 * Zero is valid and means "no timeout".
 * Exported for unit testing.
 */
export function validateTimeoutMs(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `Timeout must be a number in milliseconds (0 = no timeout). Got: ${JSON.stringify(value)}`,
    );
  }
  if (value < 0) {
    throw new Error(
      `Timeout must be a non-negative number (0 = no timeout). Got: ${value}`,
    );
  }
}

/**
 * Look up the appropriate validator for a pkg + settingPath combination.
 * Returns null when no validator is registered for the path.
 */
function getValidator(pkg, settingPath) {
  if (pkg === "claude") return CLAUDE_VALIDATORS[settingPath] ?? null;
  if (pkg === "llm") {
    return LLM_VALIDATORS[settingPath] ?? getLLMRoutingValidator(settingPath);
  }
  if (pkg === "cli") {
    if (settingPath === "timeoutMs") return validateTimeoutMs;
    if (settingPath.startsWith("timeouts.")) return validateTimeoutMs;
  }
  if (pkg === "selfHeal") return SELF_HEAL_VALIDATORS[settingPath] ?? null;
  if (pkg === "hench") return HENCH_VALIDATORS[settingPath] ?? null;
  if (pkg === "rex") return REX_VALIDATORS[settingPath] ?? null;
  if (pkg === "graview" && settingPath === "allowNpx") return validateBooleanSetting;
  if (pkg === "sandbox") return SANDBOX_VALIDATORS[settingPath] ?? rejectUnknownSandboxSetting;
  return null;
}

/** One of a fixed set of words; the reader ignores anything else and uses its default. */
function oneOf(...allowed) {
  return (value) => {
    if (!allowed.includes(value)) throw new Error(`expected ${allowed.join(" or ")}, got ${JSON.stringify(value)}`);
  };
}

/** `sandbox.*` as resolveSandboxSetting (@n-dx/llm-client) reads it. */
const SANDBOX_VALIDATORS = { mode: oneOf("on", "off"), network: oneOf("loopback", "none", "allow") };

function rejectUnknownSandboxSetting() {
  throw new Error("the sandbox settings are sandbox.mode (on or off) and sandbox.network (loopback, none or allow)");
}

/** A setting the reader takes only as true or false: `yes` or `1` would be stored and then ignored. */
function validateBooleanSetting(value) {
  if (typeof value !== "boolean") throw new Error(`expected true or false, got ${JSON.stringify(value)}`);
}

const REVIEW_MODES = ["off", "self", "pair"];
/** CLI vendors that can review in pair mode. Mirrors hench's `ReviewerVendor`. */
const REVIEWER_VENDORS = ["claude", "codex"];
/** Mirrors hench's `MIN_REVIEW_ROUNDS` / `MAX_REVIEW_ROUNDS`; core imports no package. */
const MIN_REVIEW_ROUNDS = 1;
const MAX_REVIEW_ROUNDS = 3;

/** Mirrors hench's `DEFAULT_REVIEW_ROUNDS`. */
const DEFAULT_REVIEW_ROUNDS = 2;

/** Mirrors hench's `MIN_QUICK_REVIEWS` / `MAX_QUICK_REVIEWS`. */
const MIN_QUICK_REVIEWS = 1;
const MAX_QUICK_REVIEWS = 5;

/**
 * Settings `ndx pair-programming` reviews with, read from `hench.review.*`
 * (`.hench/config.json`) and `llm.*` (`.n-dx.json`). A value that is unset
 * falls back to its default; a set-but-unusable one also adds a warning.
 *
 * @param {string} dir  Project root.
 * @param {string | undefined} primaryVendor  The vendor doing the work.
 * @returns {Promise<{
 *   vendor?: "claude" | "codex";
 *   modelFor: (reviewer: string) => string | undefined;
 *   rounds: number;
 *   warnings: string[];
 * }>}
 */
export async function readReviewerSettings(dir, primaryVendor) {
  const henchConfig = await loadOptionalJSON(join(resolveLayout(dir).henchDir, "config.json"));
  const llm = (await loadProjectConfig(dir))?.llm;
  const review = henchConfig?.review ?? {};
  const warnings = [];

  let vendor;
  if (review.vendor !== undefined) {
    if (!REVIEWER_VENDORS.includes(review.vendor)) {
      warnings.push(
        `hench.review.vendor "${review.vendor}" is not one of ${REVIEWER_VENDORS.join(", ")}; using the default reviewer.`,
      );
    } else if (review.vendor === primaryVendor) {
      warnings.push(
        `hench.review.vendor "${review.vendor}" is the primary vendor; using the default reviewer instead.`,
      );
    } else {
      vendor = review.vendor;
    }
  }

  let rounds = DEFAULT_REVIEW_ROUNDS;
  if (review.rounds !== undefined) {
    if (Number.isInteger(review.rounds) && review.rounds >= MIN_REVIEW_ROUNDS && review.rounds <= MAX_REVIEW_ROUNDS) {
      rounds = review.rounds;
    } else {
      warnings.push(
        `hench.review.rounds "${review.rounds}" is not a whole number from ${MIN_REVIEW_ROUNDS} to ${MAX_REVIEW_ROUNDS}; using ${DEFAULT_REVIEW_ROUNDS}.`,
      );
    }
  }

  const pick = (v) => (typeof v === "string" && v.length > 0 ? v : undefined);
  const modelFor = (reviewer) => pick(llm?.[reviewer]?.reviewModel) ?? pick(llm?.reviewModel);

  return { vendor, modelFor, rounds, warnings };
}

/**
 * Validators for hench.* keys written to `.hench/config.json`. hench refuses to
 * start on a file its own schema rejects, so a value that schema would refuse
 * is stopped here, with a message, rather than at the next `ndx work`. Only the
 * keys that need more than their type are listed.
 */
const HENCH_VALIDATORS = {
  "review.mode": (value) => {
    if (!REVIEW_MODES.includes(value)) {
      throw new Error(`Invalid review mode "${value}". Expected one of: ${REVIEW_MODES.join(", ")}.`);
    }
  },
  "review.vendor": (value) => {
    if (!REVIEWER_VENDORS.includes(value)) {
      throw new Error(`Invalid reviewer "${value}". Expected one of: ${REVIEWER_VENDORS.join(", ")}.`);
    }
  },
  "review.rounds": (value) => {
    if (!Number.isInteger(value) || value < MIN_REVIEW_ROUNDS || value > MAX_REVIEW_ROUNDS) {
      throw new Error(
        `Invalid review rounds "${value}". Expected a whole number from ${MIN_REVIEW_ROUNDS} to ${MAX_REVIEW_ROUNDS}.`,
      );
    }
  },
  "quickReview.enabled": (value) => {
    if (typeof value !== "boolean") {
      throw new Error(`Invalid quickReview.enabled "${value}". Expected true or false.`);
    }
  },
  "quickReview.reviews": (value) => {
    if (!Number.isInteger(value) || value < MIN_QUICK_REVIEWS || value > MAX_QUICK_REVIEWS) {
      throw new Error(
        `Invalid quickReview.reviews "${value}". Expected a whole number from ${MIN_QUICK_REVIEWS} to ${MAX_QUICK_REVIEWS}.`,
      );
    }
  },
  "escalation.enabled": (value) => {
    if (typeof value !== "boolean") {
      throw new Error(`Invalid escalation.enabled "${value}". Expected true or false.`);
    }
  },
  "escalation.after": (value) => requirePositiveInteger("escalation.after", value),
  "escalation.maxAttempts": (value) => requirePositiveInteger("escalation.maxAttempts", value),
  "testGate.maxWorkers": (value) => requirePositiveInteger("testGate.maxWorkers", value),
  "escalation.vendor": (value) => {
    if (!ESCALATION_VENDORS.includes(value)) {
      throw new Error(`Invalid escalation vendor "${value}". Expected one of: ${ESCALATION_VENDORS.join(", ")}.`);
    }
  },
};

/** Vendors `hench.escalation.vendor` accepts: every vendor hench can run on. */
const ESCALATION_VENDORS = ["claude", "codex", "google", "local"];

/** Refuse anything but a whole number of at least 1, as hench's schema does. */
function requirePositiveInteger(key, value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`Invalid ${key} "${value}". Expected a whole number of at least 1.`);
  }
}

/** Mirrors rex's `ATTRIBUTION_MODES` (core/identity.ts); core imports no package. */
const REX_ATTRIBUTION_MODES = ["full", "name", "none"];
/** Mirrors rex's `DEFAULT_ATTRIBUTION`. */
const DEFAULT_REX_ATTRIBUTION = "full";

/** Validators for specific rex config keys. */
const REX_VALIDATORS = {
  // Rex reads it only as a boolean (core/short-title-policy.ts): "off" or 0
  // would be stored and then read as the default, which is on.
  generateShortTitles: validateBooleanSetting,
  attribution: (value) => {
    if (!REX_ATTRIBUTION_MODES.includes(value)) {
      throw new Error(`Invalid attribution "${value}". Expected one of: ${REX_ATTRIBUTION_MODES.join(", ")}.`);
    }
  },
};

/**
 * Validators for specific claude config keys.
 * Each returns nothing on success or throws with a message.
 */
const CLAUDE_VALIDATORS = {
  cli_path: validateCliPath,
  api_key: validateApiKey,
  api_endpoint: validateApiEndpoint,
  model: validateModel,
};

/**
 * Validate llm.vendor.
 */
function validateLLMVendor(value) {
  if (!LLM_VENDORS.includes(value)) {
    throw new Error(
      `Invalid vendor "${value}". Expected one of: ${LLM_VENDORS.join(", ")}.`,
    );
  }
}

/** Values `llm.<vendor>.auth` accepts. Mirrors llm-client's `VENDOR_AUTH_VALUES`; core imports no package. */
const VENDOR_AUTH_VALUES = ["cli", "api", "auto"];

/**
 * Validate llm.<vendor>.auth: cli, api or auto. Gemini has no CLI login, so
 * `cli` is refused for google, naming the value that works.
 * @param {"claude" | "codex" | "google"} vendor
 */
function validateVendorAuth(vendor) {
  return (value) => {
    if (vendor === "google" && value === "cli") {
      throw new Error(
        `Invalid llm.google.auth "cli": Gemini has no CLI login. Use "api" (or "auto", the same for google).`,
      );
    }
    if (!VENDOR_AUTH_VALUES.includes(value)) {
      throw new Error(
        `Invalid llm.${vendor}.auth "${value}". Expected one of: ${VENDOR_AUTH_VALUES.join(", ")}.`,
      );
    }
  };
}

/**
 * Validate llm.autoFailover.
 */
function validateAutoFailover(value) {
  if (typeof value !== "boolean") {
    throw new Error(
      `Invalid autoFailover value. Expected "true" or "false", got "${value}"`,
    );
  }
}

// ── Local LLM endpoint shape ─────────────────────────────────────────────────
//
// Twin of `isPlausibleLlmHost` / `isValidPort` in
// packages/llm-client/src/local-endpoint.ts. The orchestration tier imports
// nothing from packages (spawn-only rule), so the rule is inlined here and
// tests/unit/local-endpoint-parity.test.js holds the two copies equal over a
// table of hosts and ports — the same arrangement as win-spawn.js and
// child-lifecycle.js. Change both in the same commit.

/** RFC 1035's ceiling on a DNS name; longer than this cannot resolve. */
const MAX_HOST_LENGTH = 253;

/**
 * Whether `host` is something `http://${host}:${port}/v1/…` can only ever
 * address as a host. The dashboard's probes and the inference provider
 * splice the saved host straight into a URL, so a value carrying `/`, `?`,
 * `#`, `@`, `\` or whitespace would rewrite the path, the query or the
 * authority of the request instead — `127.0.0.1/x?` fetches
 * `/x?:1234/v1/models`, and `u@127.0.0.1` sends credentials. The round trip
 * through `URL` proves the whole string is consumed as the hostname.
 *
 * A shape check, not an allowlist: a LAN GPU box is a supported configuration.
 *
 * @param {unknown} host
 * @returns {host is string}
 */
export function isPlausibleLlmHost(host) {
  if (typeof host !== "string" || host.length === 0 || host.length > MAX_HOST_LENGTH) return false;
  if (/[\s/?#@\\]/.test(host)) return false;
  let url;
  try {
    url = new URL(`http://${host}:1/`);
  } catch {
    return false;
  }
  // The whole input must have become the authority and nothing else. Compare
  // the round-tripped URL, not the hostname text: WHATWG normalises `127.1`,
  // an expanded IPv6 literal or an IDN name, and inference accepts all three.
  return url.href === `http://${url.hostname}:1/`;
}

/**
 * Whether `port` is a TCP port: an integer from 1 to 65535.
 *
 * @param {unknown} port
 * @returns {port is number}
 */
export function isValidPort(port) {
  return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** Validator for a `local.*.host` key: refuses what the URL would misread. */
function validateLocalHost(key) {
  return (v) => {
    if (!isPlausibleLlmHost(v)) {
      throw new Error(
        `Invalid ${key} "${v}". Expected a hostname, an IPv4 address or a bracketed IPv6 address ` +
        `with no port, path, credentials or whitespace (e.g. localhost, 192.168.1.10, [::1], gpu-box.lan).`,
      );
    }
  };
}

/** Validator for a `local.*.port` key: the value has already been coerced, so a non-number is refused as written. */
function validateLocalPort(key) {
  return (v) => {
    if (!isValidPort(v)) {
      throw new Error(`Invalid ${key} "${v}". Expected an integer between 1 and 65535.`);
    }
  };
}

/** Validator for a key that takes a non-negative integer; `hint` is shown in the refusal. */
function validateNonNegativeInteger(key, hint) {
  return (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`Invalid ${key} "${v}". Expected a non-negative integer (${hint}).`);
    }
  };
}

/**
 * Validators for llm.* config keys in .n-dx.json.
 * Keys are setting paths relative to the llm section.
 */
const LLM_VALIDATORS = {
  vendor: validateLLMVendor,
  "claude.auth": validateVendorAuth("claude"),
  "codex.auth": validateVendorAuth("codex"),
  "google.auth": validateVendorAuth("google"),
  "claude.cli_path": validateCliPath,
  "claude.api_endpoint": validateApiEndpoint,
  "claude.model": validateModel,
  "codex.cli_path": validateCodexCliPath,
  "codex.api_endpoint": validateApiEndpoint,
  "codex.model": validateModel,
  "google.api_key": validateGoogleApiKey,
  "google.api_endpoint": validateApiEndpoint,
  "google.model": validateGoogleModel,
  "google.lightModel": validateGoogleLightModel,
  "google.apiKeyEnv": validateGoogleApiKeyEnv,
  // local — LM Studio / OpenAI-compatible local server
  "local.host": validateLocalHost("local.host"),
  "local.port": validateLocalPort("local.port"),
  "local.model": validateModel,
  "local.lightModel": validateModel,
  "local.maxContextTokens": (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`Invalid local.maxContextTokens "${v}". Expected a positive integer (e.g. 32768).`);
    }
  },
  "local.timeoutMs": (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(
        `Invalid local.timeoutMs "${v}". Expected a non-negative integer in milliseconds ` +
        `(e.g. 7200000 for 2 hours), or 0 for no timeout.`,
      );
    }
  },
  "local.maxRetries": validateNonNegativeInteger("local.maxRetries", "e.g. 10, or 0 to fail on the first refused connection"),
  "local.retryBaseDelayMs": validateNonNegativeInteger("local.retryBaseDelayMs", "milliseconds, e.g. 2000"),
  "local.retryMaxDelayMs": validateNonNegativeInteger("local.retryMaxDelayMs", "milliseconds, e.g. 60000"),
  "local.maxFormatRetries": validateNonNegativeInteger("local.maxFormatRetries", "e.g. 5, or 0 to fail on the first malformed reply"),
  "local.verifier.host": validateLocalHost("local.verifier.host"),
  "local.verifier.port": validateLocalPort("local.verifier.port"),
  "local.verifier.model": validateModel,
  "local.verifier.maxCycles": (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) {
      throw new Error(`Invalid local.verifier.maxCycles "${v}". Expected a positive integer (e.g. 2).`);
    }
  },
  autoFailover: validateAutoFailover,
  "typesafe.required": (v) => {
    if (v !== true && v !== false && v !== "true" && v !== "false") {
      throw new Error(`Invalid llm.typesafe.required "${v}". Expected true or false.`);
    }
  },
  "escalation.enabled": (v) => {
    if (v !== true && v !== false && v !== "true" && v !== "false") {
      throw new Error(
        `Invalid llm.escalation.enabled "${v}". Expected true or false.`,
      );
    }
  },
  "escalation.maxSteps": (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(
        `Invalid llm.escalation.maxSteps "${v}". Expected a non-negative integer ` +
          "(0 disables escalation; 1 is the recommended single step).",
      );
    }
  },
};

/**
 * Routing tiers a `llm.routes.<class>` value may name.
 *
 * Duplicated from `@n-dx/llm-client` rather than imported: orchestration-tier
 * scripts must not import from packages, which is why `LLM_VENDOR` above is
 * declared locally too. Keep in sync with `TaskTier` in `llm-client`.
 */
const TASK_TIERS = new Set(["light", "standard", "heavy", "free"]);

/**
 * Effort levels a `llm.effort.<class>` value may name — the vendor's
 * documented vocabulary across clients. The provider validates support for
 * the selected model before sending a configured effort.
 */
const EFFORT_LEVELS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);

// Review selects its model through reviewModel / saved reviewTier, not routes.
export const EFFORT_ONLY_TASK_CLASSES = new Set(["agent.review"]);

/**
 * Known task classes and the tier each routes to by default.
 *
 * Duplicated from `DEFAULT_ROUTES` in `@n-dx/llm-client` rather than imported:
 * orchestration-tier scripts must not import from packages, which is why
 * `LLM_VENDOR` and the tier/effort sets above are declared locally too. The
 * copy is not trusted to stay correct on its own — `tests/integration/
 * task-class-sync.test.js` fails when it drifts from the registry.
 *
 * Used for two things only, both advisory: listing the classes in `--help`,
 * and telling a user who mistypes one that their route will never match.
 * Routing itself never consults this — an unknown class is written as given,
 * because glob keys and classes newer than this copy must keep working.
 */
export const TASK_CLASSES = {
  // hench
  "agent.execute": "standard",
  "git.commit-message": "light",
  "context.summarize": "light",
  "context.distill": "standard",
  // rex
  "prd.propose": "standard",
  "prd.consolidate-check": "light",
  "prd.decompose": "light",
  "prd.rename": "light",
  "prd.merge": "light",
  "prd.assess": "light",
  "prd.modify": "standard",
  "prd.clarify": "light",
  "prd.spec": "standard",
  "prd.smart-add": "standard",
  "prd.restructure": "standard",
  // Placement of a change on the product layer; uncalibrated, so its pick only
  // auto-accepts when it agrees with the rules.
  "prd.place": "standard",
  // Jev placement: additive to prd.place and deliberately not in
  // DEFAULT_JUDGMENT_ROUTES, so an exported TYPESAFE_API_KEY alone never enables it.
  "prd.place.judge": "standard",
  // Jev review of a migration plan (rex migrations/v1-to-v2): opt-in through
  // rex.placement.models or a migration option, never a default judgment route.
  "prd.migrate.judge": "standard",
  // sourcevision
  "code.classify": "light",
  "zone.enrich-scan": "light",
  "zone.enrich-deep": "standard",
  "zone.meta-eval": "standard",
  // Judgment classes: answered by TypeSafe Jev when TYPESAFE_API_KEY is set
  // (llm.routes.<class> = "typesafe" names it explicitly); the tier is the
  // text-model fallback resolveTaskModel reports for them.
  "finding.judge": "light",
  "zone.judge": "light",
  // web
  "sourcevision.ask": "standard",
  // Reads one typed request into a draft: checked against a schema, and shown before it is saved.
  "app.read": "light",
};

/**
 * Levenshtein distance, iterative with a single row.
 *
 * Local and tiny on purpose: the only consumer is the did-you-mean hint
 * below, and pulling a dependency into the orchestration tier for twenty
 * lines of arithmetic would cost more than it saves.
 */
function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, substitution);
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * Maximum edit distance at which a suggestion is offered.
 *
 * Three catches the realistic typos — a transposition, a dropped or doubled
 * character, a wrong suffix — without pointing `zone.enrich-scan` at
 * `code.classify` and sending someone down the wrong path. Beyond it the note
 * still appears; only the suggestion is withheld.
 */
const TASK_CLASS_SUGGESTION_MAX_DISTANCE = 3;

/**
 * Nearest known task class to `candidate`, or null when nothing is close.
 */
export function nearestTaskClass(candidate) {
  let best = null;
  for (const known of Object.keys(TASK_CLASSES)) {
    const distance = editDistance(candidate, known);
    if (distance <= TASK_CLASS_SUGGESTION_MAX_DISTANCE && (!best || distance < best.distance)) {
      best = { known, distance };
    }
  }
  return best ? best.known : null;
}

/**
 * Advisory note for a `llm.routes.<class>` / `llm.effort.<class>` write whose
 * class this build does not recognize. Returns null when the class is known,
 * or is a glob pattern (which is a routing feature, not a typo).
 *
 * Deliberately advisory: rejecting would break glob keys and any class added
 * to the registry after this copy was written. The value is written either
 * way; the user simply learns that a route which will never match looks like
 * a mistake.
 */
export function describeUnknownTaskClass(settingPath) {
  const prefix = ["routes.", "effort."].find((p) => settingPath.startsWith(p));
  if (!prefix) return null;

  const taskClass = settingPath.slice(prefix.length);
  if (!taskClass || taskClass.includes("*")) return null;
  if (EFFORT_ONLY_TASK_CLASSES.has(taskClass)) {
    return prefix === "effort." ? null
      : `Note: "${taskClass}" is effort-only; this route has no effect. ` +
        "Set llm.<vendor>.reviewModel or the task's reviewTier instead.";
  }
  if (Object.hasOwn(TASK_CLASSES, taskClass)) return null;

  const suggestion = nearestTaskClass(taskClass);
  const lead = `Note: "${taskClass}" is not a task class this build knows about.`;
  return suggestion
    ? `${lead} Did you mean "${suggestion}"? Setting it anyway — ` +
        "run 'ndx config --help' for the full list."
    : `${lead} Setting it anyway, but it will not match any call site unless a ` +
        "newer n-dx defines it. Run 'ndx config --help' for the known classes.";
}

/**
 * Validators for the parameterized `llm.*` routing keys.
 *
 * These paths carry a variable segment (`llm.tiers.<vendor>.<tier>`,
 * `llm.routes.<class>`, `llm.effort.<class>`), so they cannot be looked up in
 * the exact-match {@link LLM_VALIDATORS} table.
 *
 * The strictness is deliberately asymmetric. Values are checked strictly, and
 * so is the *shape* of a tier path — an unrecognized vendor or tier there is
 * a typo, never a feature. Route and effort *class names* are left open:
 * glob keys (`prd.*`, `*`) are the documented routing design, and this tier
 * cannot see the task-class registry to tell a new class from a misspelled
 * one without importing from a package.
 *
 * @param {string} settingPath Path within the `llm` section (no `llm.` prefix).
 * @returns {((value: unknown) => void) | null}
 */
function getLLMRoutingValidator(settingPath) {
  if (settingPath.startsWith("tiers.")) {
    const rest = settingPath.slice("tiers.".length);
    const [vendor, tier, ...extra] = rest.split(".");
    return (value) => {
      if (!vendor || !Object.values(LLM_VENDOR).includes(vendor)) {
        throw new Error(
          `Invalid vendor "${vendor}" in llm.tiers.${rest}. ` +
            `Expected one of: ${Object.values(LLM_VENDOR).join(", ")}.`,
        );
      }
      if (!tier || !TASK_TIERS.has(tier)) {
        throw new Error(
          `Invalid tier "${tier ?? ""}" in llm.tiers.${rest}. ` +
            `Expected one of: ${[...TASK_TIERS].join(", ")}.`,
        );
      }
      if (extra.length > 0) {
        throw new Error(
          `Unexpected extra path segments in llm.tiers.${rest}. ` +
            "Expected llm.tiers.<vendor>.<tier>.",
        );
      }
      if (typeof value !== "string" || !value.trim()) {
        throw new Error(
          `Invalid model for llm.tiers.${rest}: expected a non-empty model ID.\n` +
            `  Example: n-dx config llm.tiers.${vendor}.${tier} <model-id>`,
        );
      }
    };
  }

  if (settingPath.startsWith("routes.")) {
    const taskClass = settingPath.slice("routes.".length);
    return (value) => {
      if (!taskClass) {
        throw new Error("Missing task class in llm.routes.<class>.");
      }
      if (typeof value !== "string" || !TASK_TIERS.has(value)) {
        throw new Error(
          `Invalid tier "${value}" for llm.routes.${taskClass}. ` +
            `Expected one of: ${[...TASK_TIERS].join(", ")}.`,
        );
      }
    };
  }

  if (settingPath.startsWith("effort.")) {
    const taskClass = settingPath.slice("effort.".length);
    return (value) => {
      if (!taskClass) {
        throw new Error("Missing task class in llm.effort.<class>.");
      }
      if (typeof value !== "string" || !EFFORT_LEVELS.has(value)) {
        throw new Error(
          `Invalid effort "${value}" for llm.effort.${taskClass}. ` +
            `Expected one of: ${[...EFFORT_LEVELS].join(", ")}.`,
        );
      }
    };
  }

  return null;
}

/**
 * The vendor CLI binary n-dx spawns for `vendor`: `llm.<vendor>.cli_path`
 * (legacy `claude.cli_path` for Claude), else the bare name, resolved on PATH.
 *
 * Read through llm-client's `loadLLMConfig`, never the raw merged config: the
 * binary runs with the user's environment, so a shared `.n-dx.json` may choose
 * it only once the repository is trusted (llm-client `credential-routing.ts`).
 * `.n-dx.local.json`, where `ndx config` writes `cli_path`, always applies.
 *
 * @param {string} dir  Project directory
 * @param {"claude" | "codex"} vendor
 * @returns {Promise<string>}
 */
export async function loadVendorCliPath(dir, vendor) {
  const { loadLLMConfig } = await import("@n-dx/llm-client");
  const configured = (await loadLLMConfig(dir))[vendor]?.cli_path?.trim();
  return configured || vendor;
}

/**
 * `-c` overrides for every `codex exec` core spawns: they blank the Codex
 * credentials in the commands the agent runs, whatever the user's Codex
 * config allows (llm-client `codexShellEnvFlags`).
 * @returns {Promise<string[]>}
 */
export async function loadCodexShellEnvFlags() {
  const { codexShellEnvFlags } = await import("@n-dx/llm-client");
  return codexShellEnvFlags();
}

/** Read-only, unattended review policy, including shell credential masking.
 * Keep compilation at this existing spawn-exempt config boundary.
 * @returns {Promise<string[]>}
 */
export async function loadCodexReviewerFlags() {
  const { compileCodexPolicyFlags, DEFAULT_EXECUTION_POLICY } = await import("@n-dx/llm-client");
  return compileCodexPolicyFlags({
    ...DEFAULT_EXECUTION_POLICY, sandbox: "read-only", approvals: "never",
    networkAccess: false, writableRoots: [],
  });
}

/** The auth preflight's arguments for a CLI vendor. */
async function vendorAuthPreflightArgs(vendor) {
  return vendor === LLM_VENDOR.CODEX
    ? ["exec", ...(await loadCodexShellEnvFlags()), "--skip-git-repo-check", "Reply with exactly: ok"]
    : ["-p", "Reply with exactly: ok", "--output-format", "json"];
}

/**
 * Run provider auth preflight for the selected vendor.
 * Returns an object instead of throwing so callers can branch deterministically.
 *
 * For google, performs a lightweight HTTP call to the Gemini API, reading its
 * settings from `dir` through the trust-gated loader rather than `llmConfig`.
 * For claude/codex, spawns the vendor CLI ({@link loadVendorCliPath})
 * synchronously.
 *
 * @returns {Promise<{ ok: boolean, binary?: string, args?: string[], apiKeyEnv?: string, detail?: string, errorCode?: string }>}
 */
async function runVendorAuthPreflight(dir, vendor, llmConfig) {
  if (vendor === LLM_VENDOR.GOOGLE) {
    return runGoogleApiPreflight(dir);
  }

  if (vendor === LLM_VENDOR.LOCAL) {
    return runLocalApiPreflight(llmConfig);
  }

  const cliVendor = vendor === LLM_VENDOR.CODEX ? LLM_VENDOR.CODEX : LLM_VENDOR.CLAUDE;
  const binary = await loadVendorCliPath(dir, cliVendor);
  const args = await vendorAuthPreflightArgs(vendor);
  // The agent loop's vendor environment: no credential outside the vendor's mode.
  let env;
  try {
    env = await loadVendorCheckEnv(dir, cliVendor);
  } catch (err) {
    // llm.<vendor>.auth "api" with no usable key: a failed preflight, not a crash.
    if (err?.reason !== "auth") throw err;
    return { ok: false, binary, args, detail: err.message, errorCode: preflightNoKeyCode(cliVendor) };
  }
  try {
    // Windows-safe: routes .cmd shims through cmd.exe with a self-quoted
    // verbatim command line (GH #37/#68/#69) — see execFileSyncCli.
    execFileSyncCli(binary, args, {
      encoding: "utf-8",
      timeout: 15000,
      stdio: "pipe",
      env,
    });
    return { ok: true, binary, args };
  } catch (err) {
    const stderr =
      typeof err?.stderr === "string"
        ? err.stderr
        : Buffer.isBuffer(err?.stderr)
          ? err.stderr.toString("utf-8")
          : "";
    const stdout =
      typeof err?.stdout === "string"
        ? err.stdout
        : Buffer.isBuffer(err?.stdout)
          ? err.stdout.toString("utf-8")
          : "";
    const combined = stderr || stdout || err?.message || "";
    // Claude Code refuses to run nested inside another Claude Code session.
    // This error means the binary is present and the user is authenticated.
    if (
      combined.includes("cannot be launched inside another Claude Code session")
    ) {
      return { ok: true, binary, args };
    }
    const detail = combined.trim() || "unknown error";
    return {
      ok: false,
      binary,
      args,
      detail,
      errorCode: typeof err?.code === "string" ? err.code : undefined,
    };
  }
}

/** The preflight error code for `llm.<vendor>.auth api` with no usable key. */
function preflightNoKeyCode(vendor) {
  return `NDX_${vendor.toUpperCase()}_PREFLIGHT_NO_KEY`;
}

function isBareCommand(binary) {
  return (
    typeof binary === "string" &&
    binary.length > 0 &&
    !binary.includes("/") &&
    !binary.includes("\\")
  );
}

/**
 * Detect whether a CLI preflight failure detail indicates rejected/expired
 * credentials (as opposed to a missing binary or a launch/PATH problem).
 */
function isAuthFailureDetail(detail) {
  if (!detail) return false;
  return /\b40[13]\b|unauthorized|invalid[\s_-]*api[\s_-]*key|authentication[\s_-]*(error|failed|fail|invalid|expired)|token[\s_-]*expired|expired|oauth|credential|please\s*login|not\s*logged\s*in|login\s*required/i.test(
    detail,
  );
}

function formatClaudePreflightFailure(preflight) {
  const detail = preflight.detail || "unknown error";
  const binary = preflight.binary;
  const retryCommand = "ndx config llm.vendor claude";

  if (preflight.errorCode === "ENOENT" || detail.includes("ENOENT")) {
    if (binary === "claude" || !isBareCommand(binary)) {
      return {
        code: "NDX_CLAUDE_PREFLIGHT_NOT_INSTALLED",
        lines: [
          "Install the Claude Code CLI before selecting Claude for this project.",
          "Install command: npm install -g @anthropic-ai/claude-code",
          `Verify installation: ${binary === "claude" ? "claude" : binary} --version`,
          `Retry after installation: ${retryCommand}`,
        ],
      };
    }

    return {
      code: "NDX_CLAUDE_PREFLIGHT_NOT_ON_PATH",
      lines: [
        "Verify what ndx can resolve from this shell and fix PATH resolution before retrying.",
        `Check PATH resolution: command -v ${binary}`,
        `If the binary exists elsewhere, either update PATH or set 'n-dx config llm.claude.cli_path /absolute/path/to/claude'.`,
        `Retry after fixing PATH: ${retryCommand}`,
      ],
    };
  }

  return {
    code: "NDX_CLAUDE_PREFLIGHT_INVOKE_FAILED",
    lines: [
      "Claude appears to be installed, but ndx could not launch a usable executable from this environment.",
      `Verify the executable ndx can launch: '${binary} --version'`,
      `If that succeeds, run the same binary directly with the preflight arguments and confirm it works outside ndx.`,
      "If ndx is resolving the wrong executable, update PATH or set 'n-dx config llm.claude.cli_path /absolute/path/to/claude'.",
      `Retry after fixing the executable resolution: ${retryCommand}`,
    ],
  };
}

/**
 * Print concise re-authentication guidance for a preflight auth failure.
 * Uses the canonical, JSON-free wording shared with the runtime providers so
 * every entry point (ndx init/work/plan/analyze) reads identically. The NDX
 * error code is emitted only as a dim, secondary diagnostic line.
 */
async function printAuthFailureGuidance(vendor, code) {
  const { authFailureGuidance } = await import("@n-dx/llm-client");
  const { red, yellow, dim } = await import("./cli-brand.js");
  const guidance = authFailureGuidance(vendor);
  console.error(red(`✗ ${guidance.headline}`));
  for (const line of guidance.remediation) {
    console.error(yellow(`  ${line}`));
  }
  console.error(`  Then retry: ndx config llm.vendor ${vendor}`);
  if (code) {
    console.error(dim(`  [${code}]`));
  }
}

async function printVendorPreflightFailure(vendor, preflight, llmConfig) {
  const { red, yellow, dim } = await import("./cli-brand.js");
  // Google uses API-key auth — no binary / CLI args to display.
  if (vendor === LLM_VENDOR.GOOGLE) {
    const errorCode = preflight.errorCode || "NDX_GOOGLE_PREFLIGHT_FAILED";
    // The variable the preflight actually read, after the trust gate.
    const apiKeyEnvVar = preflight.apiKeyEnv || "GEMINI_API_KEY";
    // A rejected or malformed key is an invalid-credentials problem →
    // canonical re-auth guidance.
    if (
      errorCode === "NDX_GOOGLE_PREFLIGHT_AUTH_FAILED" ||
      errorCode === "NDX_GOOGLE_PREFLIGHT_INVALID_KEY_FORMAT"
    ) {
      await printAuthFailureGuidance(LLM_VENDOR.GOOGLE, errorCode);
      return;
    }
    // No key configured yet → distinct "missing API key" root cause.
    if (errorCode === "NDX_GOOGLE_PREFLIGHT_NO_KEY") {
      console.error(red("✗ No API key configured for Google."));
      console.error(yellow("  Store your API key: ndx config credentials.google"));
      console.error(yellow(`  Or set the env var: export ${apiKeyEnvVar}`));
      console.error("  Get a key: https://aistudio.google.com/apikey");
      console.error(dim(`  [${errorCode}]`));
      return;
    }
    // Network / HTTP failure — concise, no raw payload.
    console.error(red("✗ Provider auth preflight failed for Google."));
    if (preflight.detail && !looksLikeJson(preflight.detail)) {
      console.error(`  ${preflight.detail}`);
    }
    console.error(yellow("  Retry after resolving the issue: ndx config llm.vendor google"));
    console.error(dim(`  [${errorCode}]`));
    return;
  }

  // CLI-based vendors under auth api with no usable key: the detail names the
  // key and how to store it; login guidance would not help.
  if (preflight.errorCode === preflightNoKeyCode(vendor)) {
    console.error(red(`✗ ${preflight.detail}`));
    console.error(dim(`  [${preflight.errorCode}]`));
    return;
  }

  // CLI-based vendors (claude, codex): a rejected/expired credential is an
  // auth failure → canonical re-auth guidance, never a raw payload dump.
  if (isAuthFailureDetail(preflight.detail)) {
    const code =
      vendor === LLM_VENDOR.CODEX
        ? "NDX_CODEX_PREFLIGHT_AUTH_FAILED"
        : "NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED";
    await printAuthFailureGuidance(vendor, code);
    return;
  }

  // Local vendor: server connectivity failure — guide user to start their
  // local server rather than suggesting a login command.
  if (vendor === LLM_VENDOR.LOCAL) {
    const host = llmConfig?.local?.host || "localhost";
    const port = llmConfig?.local?.port || 1234;
    console.error(red(`✗ Cannot reach local LLM server at http://${host}:${port}.`));
    if (preflight.detail && !looksLikeJson(preflight.detail)) {
      console.error(`  ${preflight.detail}`);
    }
    console.error(yellow("  Start LM Studio (or Ollama) and enable its local server, then retry."));
    console.error(yellow(`  LM Studio: Developer tab → "Start Server". Ollama: 'ollama serve'.`));
    console.error(yellow(`  Configure host/port: ndx config llm.local.host <host> / ndx config llm.local.port <port>`));
    return;
  }

  if (vendor !== LLM_VENDOR.CLAUDE) {
    // codex (or other CLI vendor) non-auth launch failure.
    // The binary the preflight actually ran, after the trust gate.
    const loginCommand = `${preflight.binary || vendor} login`;
    console.error(red(`✗ Provider auth preflight failed for "${vendor}".`));
    if (preflight.detail && !looksLikeJson(preflight.detail)) {
      console.error(`  ${preflight.detail}`);
    }
    console.error(
      yellow(`  Next step: run '${loginCommand}', then retry 'ndx config llm.vendor ${vendor}'.`),
    );
    return;
  }

  // claude non-auth failure (not installed / not on PATH / could not launch).
  const classified = formatClaudePreflightFailure(preflight);
  console.error(red(`✗ ${classified.lines[0]}`));
  for (const line of classified.lines.slice(1)) {
    console.error(yellow(`  ${line}`));
  }
  console.error(dim(`  [${classified.code}]`));
}

/** Detect a JSON-looking payload so raw blobs never reach user output. */
function looksLikeJson(detail) {
  if (!detail) return false;
  const trimmed = detail.trim();
  return (
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    /"[\w.-]+"\s*:/.test(trimmed)
  );
}

// ── Display ──────────────────────────────────────────────────────────────────

function formatValue(value) {
  if (Array.isArray(value)) {
    return value.join(", ");
  }
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value, null, 2);
  }
  return String(value);
}

function flattenConfig(obj, prefix = "") {
  const entries = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      entries.push(...flattenConfig(value, path));
    } else {
      entries.push({ path, value });
    }
  }
  return entries;
}

function printSection(label, config, logFn = console.log) {
  logFn(`\n  ${label}`);
  const entries = flattenConfig(config);
  const maxPath = Math.max(...entries.map((e) => e.path.length));
  for (const { path, value } of entries) {
    logFn(`    ${path.padEnd(maxPath + 2)}${formatValue(value)}`);
  }
}

// ── Help text ────────────────────────────────────────────────────────────────

/**
 * Exported so `tests/e2e/hench-config-gate-contract.test.js` can read the
 * documented `hench.*` keys, and `tests/e2e/config-help-features.test.js` the
 * `features.*` keys against the dashboard's registry, without spawning the CLI: the help text is the
 * documented surface of what `ndx config` accepts, and it has to name every key
 * `hench config` and the dashboard offer. Export only — nothing imports it at
 * runtime, so the orchestration tier's spawn-only rule is untouched.
 */
export const HELP_TEXT = `n-dx config — view and edit settings across all packages

Usage:
  n-dx config [dir]                    Show all package configurations
  n-dx config <key> [dir]              Get a specific value
  n-dx config <key> <value> [dir]      Set a specific value
  n-dx config accept [dir]             Take n-dx's own config as reviewed, as
                                       ndx work --accept-config-changes does,
                                       without starting a run (refused while a
                                       run holds the config)

Keys use dot notation: <package>.<setting>

Rex settings (.rex/config.json):
  rex.project              string    Project name (default: directory name)
  rex.adapter              string    Storage adapter (default: "file")
  rex.validate             string    Validation command to run (optional)
  rex.test                 string    Test command to run (optional)
  rex.sourcevision         string    Sourcevision integration mode (default: "auto")
  rex.model                string    LLM model for analysis (optional)
  rex.generateShortTitles  boolean   Have the model write a short title (ten words or
                                     fewer) for a new or retitled item whose title runs
                                     longer; the dashboard lists show it in place of the
                                     title. One light-tier call per add or retitle, none
                                     for a title of ten words or fewer. false turns it
                                     off everywhere, the analyze prompts' request
                                     included (default: true)
  rex.attribution          string    Who PRD writes stamp as lastModifiedBy: "full"
                                     (git "Name <email>"), "name" (git user.name
                                     only) or "none" (no author; lastModified is
                                     still stamped). Existing stamps are left as
                                     they are (default: "full")

Rex performance settings (both default false — the previous path stays the
default until the faster one is chosen deliberately; override either for a
single command with REX_FAST_READS / REX_FAST_WRITES):
  rex.performance.fastReads   boolean  Read the PRD once per command instead of
                                       three times. The extra parses came from a
                                       merge written when the store and the folder
                                       tree were different backends; they are the
                                       same parse now (default: false)
  rex.performance.fastWrites  boolean  Write only the files a single-item update
                                       changes — the item's index.md and its
                                       parent's children table — instead of
                                       re-serializing the whole tree. Falls back to
                                       the full write whenever the change could move
                                       a file, such as a retitle (default: false)

Rex budget settings (token/cost usage limits):
  rex.budget.tokens        number    Max total tokens (input+output), 0 = unlimited
  rex.budget.cost          number    Max estimated cost in USD, 0 = unlimited
  rex.budget.warnAt        number    Warning threshold percentage (default: 80)
  rex.budget.abort         boolean   Abort operations when budget exceeded (default: false)

Rex LoE settings (level-of-effort estimation and decomposition):
  rex.loe.taskThresholdWeeks     number    Max task size in engineer-weeks before
                                           automatic decomposition (default: 2)
  rex.loe.maxDecompositionDepth  number    Max recursion depth for decomposition
                                           (default: 2)
  rex.loe.proposalCeiling        number    Max proposal tasks per input description
                                           before triggering consolidation (default: 10)

Hench settings (.hench/config.json):
  hench.provider           string    API provider: "cli" or "api" (default: "cli")
  hench.model              string    Deprecated and ignored (default: "sonnet"); use hench.models.<vendor>
  hench.models.<vendor>    string    Agent-only model for claude, codex, google or local
  hench.maxTurns           number    Max conversation turns per run (default: 200)
  hench.maxTokens          number    Max tokens per API request (default: 8192)
  hench.tokenBudget        number    Total tokens per run, input+cached+output (default: 0 —
                                     unlimited). A run stops once it crosses this.
  hench.maxCostUsdPerRun   number    USD spend cap for one run, priced from its tokens with the
                                     model table ndx usage quotes (default: 0 — unlimited).
                                     Checked before every vendor spawn; a run that has reached
                                     it stops with status budget_exceeded. A task's saved run
                                     block cannot set or raise it.
  hench.maxCostUsdPerDay   number    USD spend cap across runs started today (local day), read
                                     from .hench/runs before every vendor spawn (default: 0 —
                                     unlimited). Same status and saved-block rule as PerRun.
  hench.rexDir             string    Path to the rex PRD directory (default: the project's
                                     resolved rex directory — .rex, or .ndx/rex on the new layout)
  hench.apiKeyEnv          string    Env variable for API key (default: "ANTHROPIC_API_KEY").
                                     Written to .n-dx.local.json.
  hench.claudePath         string    Path to the Claude Code binary. Falls back to "claude" on
                                     PATH. Prefer claude.cli_path, which is shared across packages.
                                     Written to .n-dx.local.json; outside it the value applies
                                     only once the repository is trusted (ndx trust accept .).
  hench.language           string    Project toolchain — "typescript", "javascript", "go",
                                     "swift" or "php". Selects the hench.guard.* defaults.
  hench.loopPauseMs        number    Pause between consecutive runs in a loop (default: 2000)
  hench.maxFailedAttempts  number    Consecutive failures before a task is skipped as stuck
                                     (default: 3)
  hench.permissionMode     string    Permission mode the vendor CLI session starts in: "default",
                                     "acceptEdits", "bypassPermissions" or "plan". Autonomous
                                     'ndx work' runs default to "acceptEdits" so they do not stall
                                     in plan mode. The --permission-mode flag overrides this.
  hench.autonomous         boolean   Run without interactive prompts (default: false). Implies
                                     "acceptEdits" when hench.permissionMode is unset.
  hench.useEventPipeline   boolean   Capture the RuntimeEvent stream (default: false). Required by
                                     'hench show --events'.
  hench.useRegistryProvider boolean  Resolve the vendor through the provider registry rather than
                                     the built-in path (default: false)
  hench.rollbackOnFailure  boolean   Revert uncommitted changes when a run fails (default: true)
                                     Set to false to keep changes in place on failure.
                                     The --no-rollback flag always overrides this for one run.
  hench.autoCommit         boolean   Let the agent commit itself at the end of a run (default: false)
                                     When false (default), hench stages changes and writes the
                                     proposed commit message to .hench-commit-msg.txt, then prompts
                                     you to approve before running 'git commit -F <file>'.
                                     Set to true for unattended 'ndx work --loop' runs — the agent
                                     runs 'git commit' directly so no approval prompt interrupts
                                     the loop.
  hench.sessionStrategy    string    How task spawns relate to vendor sessions (default: "fork"
                                     where supported, else "cold"):
                                       fork  — orient once, then fork that session per task, so no
                                               task re-pays cold-start context or re-explores the repo
                                       batch — run up to hench.tasksPerSession tasks in one session
                                       cold  — a fresh spawn per task
                                     Forking supports Claude CLI and Codex CLI when its
                                     capability and identity checks pass. Unsupported CLIs,
                                     unverifiable Codex identities and hench.provider=api
                                     fall back to "cold".
  hench.tasksPerSession    number    Tasks per session under the "batch" strategy (default: 4)
  hench.parentMaxAgeHours  number    How long a cached orientation session may be forked before it
                                     is rebuilt (default: 24). Re-analyzing the repo invalidates it
                                     sooner; 'ndx work --fresh' forces a new one.
  hench.batchMaxAgeHours   number    How long a "batch" chain may keep serving tasks, measured from
                                     the task that opened it (default: 8).
  hench.batchMaxIdleHours  number    How long a "batch" chain may sit unused before it is retired
                                     (default: 1). A chain is also retired whenever the worktree,
                                     branch, analysis fingerprint, permissions, vendor or model
                                     differ from the ones it was opened under.
  hench.maxSpawnsPerTask   number    Ceiling on vendor spawns for one task (default: 8). Counts
                                     every spawn — the first, failure retries, plan-mode re-spawns,
                                     and fallbacks — so the allowances add up rather than
                                     multiplying. Hitting it fails the task with the breakdown
                                     instead of continuing to spend.
  hench.livelockThreshold  number    Identical tool calls — same name, same arguments, nothing
                                     written to disk in between — before a run is stopped as
                                     livelocked (default: 6). 0 disables the check. Raise it if a
                                     legitimate workload repeats one read-only call many times
                                     without editing anything.
  hench.promptCache        boolean   Mark cache_control breakpoints on hench.provider=api Claude
                                     requests (default: true). Set to false when
                                     claude.api_endpoint points at a gateway or proxy that rejects
                                     the cache_control field (some OpenAI-to-Anthropic shims, some
                                     enterprise gateways, Bedrock's legacy InvokeModel path for
                                     models without caching) and turn 1 fails with a 400. With
                                     false, requests are sent exactly as before prompt caching was
                                     added: plain-string system prompt, untouched tools/messages.
  hench.promptCacheTtl     string    TTL for both cache_control breakpoints: "5m" or "1h"
                                     (default: "5m"). Raise to "1h" only when tool calls
                                     (e.g. a slow test gate) regularly push the gap between
                                     turns past 5 minutes, so the prefix would otherwise be
                                     re-written at the 1.25x-input rate instead of read at
                                     0.1x. "1h" writes cost 2x input, not 1.25x — pays off
                                     only when that turn gap regularly falls between 5 and
                                     60 minutes. Cost estimates price every write at 1.25x
                                     regardless of TTL (see llm-client's config.ts), so enabling
                                     "1h" under-reports estimated spend by that difference.

Hench retry policy (transient API errors):
  hench.retry.maxRetries   number    Retry attempts for a transient error (default: 3)
  hench.retry.baseDelayMs  number    Delay before the first retry; doubles each attempt
                                     (default: 2000)
  hench.retry.maxDelayMs   number    Cap on the exponential backoff (default: 30000)

Hench context-prune settings (hench.provider=api runs only; the CLI loops let the
vendor binary manage its own window). Every key trades the same two things: how much
of the run the agent can still read verbatim, against how often the cached prompt
prefix is thrown away.
  hench.prune.triggerPairs           number   Turn-pairs tolerated before a prune fires
                                              (default: 20). Sets peak context — the prompt
                                              grows by pure append until it crosses this, so
                                              raising it raises the largest request a run sends.
  hench.prune.retainPairs            number   Turn-pairs kept verbatim after a prune
                                              (default: 10); everything older becomes a summary.
                                              Must be at least 2 and below triggerPairs — the gap
                                              between the two is how many turns of cache-friendly
                                              append-only growth follow each prune, so raising
                                              retention buys verbatim history by resetting the
                                              cache more often.
  hench.prune.transcriptMessageChars number   Characters of each dropped message the summarizer
                                              is shown (default: 2000, matching the size at which
                                              hench truncates a tool result for the run record).
                                              Anything past the cap cannot reach the summary.
                                              Raising it gives the summarizer more to work from at
                                              the cost of a larger light-tier prompt per prune.

Hench test-gate settings (mandatory full-suite gate before commit):
  hench.fullTestCommand    string    Command that runs the whole suite. Resolved from this key,
                                     then .n-dx.json hench.fullTestCommand, then auto-detected
                                     from the project (Makefile validate target, package.json
                                     test:all/test, swift/cargo/go/pytest), then prompted for.
  hench.testGate.command   string    Gate command template. Outranks hench.fullTestCommand and
                                     auto-detection. {base} is replaced with the commit the run
                                     started from (a hex SHA), e.g.
                                     "node scripts/run-all-tests.mjs affected {base}". If the
                                     template has {base} and no start commit is known, the gate
                                     falls back to the untemplated command and records
                                     testGate.scopeFallback. A template without {base} runs as
                                     written. A "test-gate: selected-suites=a,b" line in its
                                     output is recorded as testGate.suites.
  hench.testGate.rerunCommand
                           string    Re-run template for unattended runs (--auto, --yes, no TTY).
                                     When the gate fails and its output has a
                                     "test-gate: failed-suites=a,b" line, {suites} is replaced
                                     with those labels and the command runs once, e.g.
                                     "node scripts/run-all-tests.mjs {suites}". A pass counts and
                                     is recorded as testGate.flakyRerun; a failure fails the run.
                                     No re-run after a timeout or on an interactive terminal.
  hench.testGate.maxWorkers
                           number    Test worker cap (positive integer). Hench sets
                                     NDX_TEST_MAX_WORKERS to it for the gate and its re-run,
                                     post-task tests, the completion check's test run and the
                                     agent session's shell. Unset sets nothing.
  hench.testGate.hostSlot
                           boolean   Run the gate, its re-run, post-task tests and the
                                     completion check's test run one at a time per OS user,
                                     across worktrees (default: false). Queue wait does not
                                     count against fullTestTimeoutMs; Ctrl-C stops it.
                                     NDX_VALIDATION_SLOTS in the environment (1-64, default 1)
                                     lets this machine run that many at once, e.g. export
                                     NDX_VALIDATION_SLOTS=3 in your shell profile.
  hench.fullTestTimeoutMs  number    How long that command may run before it is killed and the
                                     run fails (default: 900000 — 15 minutes; 0 means no limit).
                                     Raise it for a large monorepo: the gate runs while an agent
                                     is also using the machine, and a timeout aborts a task whose
                                     work is already done. Prefer raising this over skipping the
                                     gate.
  hench.commitMsgTimeoutMs number    Mid-run auto-commit timer, armed when the agent writes
                                     .hench-commit-msg.txt. On expiry it commits whatever is
                                     staged at that moment — before the test gate, the
                                     uncommitted-work gate, or the completion write. Default 0
                                     (disabled), so the only commit happens after the task is
                                     verified complete.
  hench.promptAgentToMarkInProgress
                           boolean   Keep the workflow step telling the agent to mark its task
                                     in_progress via rex_update_status (default: false). Hench
                                     makes that transition itself before the agent starts, so
                                     the step costs a tool round trip and rewrites a value
                                     already on disk. The completion step is unaffected — that
                                     call is a request rex parks on the task claim, and it
                                     carries the resolution hench applies after the test gate.
  hench.projectSkills      array     Project skills, by directory name under .claude/skills or
                                     .agents/skills, that every run's system prompt lists by path
                                     so the agent reads one before the work it covers (agents
                                     cannot invoke skills by name). Opt-in, default none: operator
                                     workflows such as ndx-work live in the same directories.

Hench git-safety settings (pre-run commit gate):
  hench.git.checkpointThreshold  number    Lines-changed threshold at/above which the pre-run
                                           commit gate escalates: the interactive prompt warns
                                           about the change size and defaults to committing a
                                           checkpoint instead of proceeding (default: 200,
                                           0 disables escalation)
  hench.git.requireCleanTree     boolean   Refuse to start runs against a dirty working tree:
                                           interactive prompts drop the "proceed" option and
                                           non-interactive runs abort (default: false)
                                           The --allow-dirty flag overrides both settings for
                                           one run (flag > config > defaults).
  hench.git.commitMessage        string    Where the gate's proposed commit subject comes
                                           from: "deterministic" (default) builds it from the
                                           dirty file list, e.g.
                                           "chore(rex,web): pre-run checkpoint, 12 files,
                                           340 lines"; "llm" asks a light-tier model to
                                           summarise the diff instead. Only reached on the
                                           attended path — the gate prompts, and so proposes
                                           a subject, solely in an interactive TTY session.

Hench review settings (the review pass after a task validates):
  hench.review.mode        string    "off" (default), "self" or "pair". "self" is --review: the
                                     executor's own vendor re-reads its work. "pair" has the other
                                     vendor review the diff in a fresh session that edits no
                                     files and writes the findings report; the executor then
                                     fixes the must-fix findings. --review / --no-review and a
                                     task's saved review setting still win. Review needs
                                     hench.provider "cli".
  hench.review.vendor      string    Reviewer for pair mode: "claude" or "codex". Unset means the
                                     other one of the two; it must differ from the executor.
  hench.review.rounds      number    Times the executor may fix must-fix findings in pair mode,
                                     1-3 (default: 2)
                                     The reviewer's model stays llm.<vendor>.reviewModel, then
                                     llm.reviewModel, then the vendor default.
  hench.quickReview.enabled boolean  Experimental: run the quick review step after a task
                                     validates and before any review pass: fresh reviewers read
                                     the diff (default: false), and one fresh session fixes
                                     their must-fix and should-fix findings. --quick-review /
                                     --no-quick-review win for one run. Needs hench.provider
                                     "cli"; on the API provider it is skipped with a warning.
  hench.quickReview.reviews number   Reviewers a quick review starts at once, 1-5 (default: 3).
                                     They use the review model above.

Hench escalation settings (a failing task gets a stronger model before it is skipped):
  hench.escalation.enabled boolean   Escalate a task that keeps failing before skipping it as
                                     stuck (default: false). Off leaves hench.maxFailedAttempts
                                     exactly as before.
  hench.escalation.after   number    Consecutive failed attempts before the next attempt is
                                     escalated (default: 2; never later than
                                     hench.maxFailedAttempts)
  hench.escalation.vendor  string    Vendor an escalated attempt runs on: "claude", "codex",
                                     "google" or "local". Required for escalation. It runs on
                                     that vendor's CLI when it has one, else its API.
  hench.escalation.model   string    Model an escalated attempt runs on. Unset means the
                                     escalation vendor's own configured model. An explicit
                                     --model flag disables escalation for that run, and a
                                     task's saved run block still outranks this.
  hench.escalation.maxAttempts
                           number    Escalated attempts before the task is skipped as stuck
                                     (default: 1)

Hench guard settings (security boundaries):
  hench.guard.blockedPaths       string[]  Glob patterns for blocked file paths
                                           (default: .hench/**, .rex/**, .git/**, **/node_modules/**, …)
  hench.guard.allowedCommands    string[]  Whitelisted shell commands
                                           (default: npm, npx, node, git, tsc, vitest)
  hench.guard.commandTimeout     number    Command timeout in ms (default: 30000)
  hench.guard.maxFileSize        number    Max file size in bytes (default: 1048576)
  hench.guard.writeShrinkRatio   number    write_file (API and local agents) refuses to replace an
                                           existing file with content under this share of its
                                           size unless the call passes rewrite: true; the model
                                           is pointed at edit_file instead. 0-1 (default: 0.5,
                                           0 disables)
  hench.guard.writeShrinkMinBytes
                                 number    Existing files at or below this size are exempt from
                                           the shrink check (default: 1024)
  hench.guard.spawnTimeout       number    Timeout for a spawned vendor process in ms
                                           (default: 300000)
  hench.guard.sessionTimeout     number    Wall-clock limit for one vendor CLI session in ms
                                           (default: 7200000 — two hours; 0 disables). The
                                           session's process tree is stopped and the run ends
                                           with status timeout.
  hench.guard.maxConcurrentProcesses
                                 number    Simultaneous hench processes allowed (default: 3)
  hench.guard.allowedGitSubcommands
                                 string[]  Git subcommands the agent may run (default: status,
                                           add, commit, diff, log, branch, checkout, stash,
                                           show, rev-parse)
  hench.guard.policy.maxCommandsPerMinute
                                 number    Rate limit on shell commands (default: unlimited)
  hench.guard.policy.maxWritesPerMinute
                                 number    Rate limit on file writes (default: unlimited)
  hench.guard.policy.maxTotalBytesWritten
                                 number    Bytes the agent may write in one run
                                           (default: unlimited)
  hench.guard.policy.maxTotalCommands
                                 number    Commands the agent may run in one run
                                           (default: unlimited)

Hench memory settings (back off rather than exhaust the machine):
  hench.guard.memoryThrottle.enabled
                                 boolean   Delay or reject runs when system memory is low
  hench.guard.memoryThrottle.rejectThreshold
                                 number    System memory usage % at which a run is rejected
                                           outright, 0-100 (default: 95)
  hench.guard.memoryThrottle.delayThreshold
                                 number    System memory usage % at which a run is delayed with
                                           backoff, 0-100 (default: 80)
  hench.guard.memoryThrottle.baseDelayMs
                                 number    Initial backoff before a throttled run retries;
                                           doubles each attempt
  hench.guard.memoryThrottle.maxDelayMs
                                 number    Cap on the throttle backoff
  hench.guard.memoryThrottle.maxRetries
                                 number    How many times a throttled run waits before it is
                                           rejected
  hench.guard.memoryMonitor.enabled
                                 boolean   Check system memory before the agent spawns a process
  hench.guard.memoryMonitor.spawnThreshold
                                 number    System memory usage % above which a spawn is refused,
                                           0-100

Sourcevision manifest (.sourcevision/manifest.json):
  sourcevision.*           (read-only, generated by analysis)

Claude settings (.n-dx.json / .n-dx.local.json — shared across all packages):
  claude.cli_path          string    Path to Claude Code CLI binary (optional)
                                    When set, hench uses this path instead of looking
                                    for "claude" on PATH. Validated: must exist and be
                                    executable. Use --force to skip validation.
                                    Stored in .n-dx.local.json.
  claude.api_key           string    Anthropic API key (optional; kept in the credential store)
                                    When set, packages use this key instead of reading
                                    from the ANTHROPIC_API_KEY environment variable.
                                    Validated: must start with "sk-ant-". Use --force
                                    to skip validation.
                                    Stored in .n-dx.local.json (gitignored), never in
                                    the shared .n-dx.json.
                                    ${API_KEY_PERMISSION_NOTE}
  claude.api_endpoint      string    Anthropic API base URL (optional)
                                    Override the default API endpoint for proxies or
                                    compatible services.
                                    Default: https://api.anthropic.com
                                    Validated: must be a valid HTTP(S) URL.
                                    Stored in .n-dx.local.json; the shared .n-dx.json's
                                    value applies only once the repository is trusted.
  claude.model             string    Default Claude model for API calls (optional)
                                    Override the default model used by all packages.
                                    Examples: claude-sonnet-5-6, claude-opus-5-6
                                    Default: claude-sonnet-5-6
  claude.lightModel        string    Model override for light-weight tasks (optional)
                                    When set, light-tier tasks use this model instead of
                                    the default haiku. Use for cost/latency optimization.
                                    Example: claude-haiku-5-5

LLM vendor settings (.n-dx.json / .n-dx.local.json — preferred for multi-vendor setup):
  llm.vendor               string    Active LLM vendor: "claude", "codex", "google", or "local"
                                    Required for multi-vendor workflows.
  llm.claude.cli_path      string    Claude CLI path (optional; validated executable)
                                    Stored in .n-dx.local.json.
  llm.claude.api_key       string    Claude API key (optional; kept in the credential store)
                                    Stored in .n-dx.local.json.
  llm.claude.api_endpoint  string    Claude API endpoint (optional; validated URL)
                                    Stored in .n-dx.local.json.
  llm.claude.model         string    Claude default model (optional)
  llm.claude.lightModel    string    Claude model for light-weight tasks (optional)
                                    When set, commands that explicitly opt into the
                                    light tier use this model. Falls back
                                    to claude-haiku-5-5 if not set.
  llm.codex.cli_path       string    Codex CLI path (optional; validated executable)
                                    Stored in .n-dx.local.json.
  llm.codex.api_key        string    Codex API key (optional; kept in the credential store)
                                    Stored in .n-dx.local.json.
  llm.codex.api_endpoint   string    Codex API endpoint (optional; validated URL)
                                    Stored in .n-dx.local.json.
  llm.codex.model          string    Codex default model (optional)
  llm.codex.lightModel     string    Codex model for light-weight tasks (optional)
                                    When set, commands that explicitly opt into the
                                    light tier use this model.
                                    Falls back to gpt-6-luna if not set.
  llm.google.api_key       string    Google Gemini API key (optional; validated format)
                                    Stored in .n-dx.local.json.
                                    Preflight validates the key against the Gemini API.
                                    Set GEMINI_API_KEY env var as an alternative.
                                    Get a key at: https://aistudio.google.com/apikey
  llm.google.apiKeyEnv     string    Environment variable name for the Google API key
                                    (default: GEMINI_API_KEY). Override when your
                                    key is stored in a custom env var.
                                    Example: n-dx config llm.google.apiKeyEnv MY_GOOGLE_KEY
                                    Stored in .n-dx.local.json.
  llm.google.api_endpoint  string    Gemini API endpoint (optional; validated URL)
                                    Stored in .n-dx.local.json.
  llm.google.model         string    Gemini default model (optional)
                                    Must be a valid Gemini model ID starting with "gemini-".
                                    Known models: gemini-3.5-flash-lite (light),
                                    gemini-4-hydrogen (standard), gemini-4-carbon (heavy)
                                    Validation: rejects non-Gemini model IDs (e.g. "gpt-6.1-sol")
  llm.local.host           string    Hostname of the local LM Studio server (default: localhost)
  llm.local.port           number    Port of the local LM Studio server (default: 1234)
  llm.local.model          string    Model ID to request from the local server (optional)
                                    Leave unset to use whichever model is currently loaded
                                    in LM Studio.
  llm.local.lightModel     string    Local model for light-weight tasks (optional)
  llm.local.maxContextTokens number  Max context window (in tokens) for the local model (optional)
                                    When set, hench checks the assembled brief fits before
                                    sending it — failing fast instead of a cryptic HTTP 400.
                                    Match your local server's "Context Length" setting.
  llm.local.timeoutMs      number    Per-request timeout in ms for local completions
                                    (default: 300000 = 5 min; 0 = no timeout)
                                    Raise this when the model is slow to generate or load,
                                    e.g. 7200000 for 2 hours. This is separate from
                                    cli.timeoutMs / the CLI timeouts on the Workflow settings
                                    page, which bound the whole command rather than one
                                    HTTP request. It also sets how long to wait for the
                                    server's response headers, which Node otherwise caps
                                    at 300 s.
  llm.local.maxRetries     number    Retries after the local server refuses or drops the
                                    connection (or answers 429/5xx) before the request fails
                                    (default: 6; 0 = fail on the first). With the default
                                    delays that rides out about two minutes — long enough for
                                    LM Studio to reload a model. After that hench.retry.*
                                    retries the turn again before the task fails.
  llm.local.retryBaseDelayMs number  First wait in ms before a retry; each later one doubles
                                    (default: 2000)
  llm.local.retryMaxDelayMs number   Cap on one wait in ms (default: 60000)
  llm.local.maxFormatRetries number  Resends of a turn the server rejects because the model's
                                    output was malformed — a broken tool call or channel
                                    ("does not match the expected … format") — before the
                                    run fails (default: 3; 0 = fail on the first)
  llm.local.verifier.host  string    Hostname of a second local server used to review the
                                    primary model's output before finalizing a run (optional)
  llm.local.verifier.port  number    Port of the verifier server (optional)
  llm.local.verifier.model string    Model ID to request from the verifier server (optional)
  llm.local.verifier.maxCycles number Max FAIL-then-revise cycles per run (default: 2)
  llm.local.profiles       array     Saved local-server connection profiles, managed entirely
                                    by the web dashboard's LLM Provider page — not read by
                                    hench/rex/any CLI at runtime. Not meant to be hand-edited.
  llm.typesafe.required    boolean   Warn once per process when a Jev-routed call falls back
                                    to a text model because no TypeSafe key is available
                                    (default: unset, silent). Store a key with
                                    ndx config credentials.typesafe
  llm.autoFailover         boolean   Enable automatic model/vendor failover on errors (default: false)
                                    When true, hench retries failed runs on fallback models
                                    before surfacing the original error. Disabled by default
                                    to preserve existing behavior.

Task routing (which model serves which kind of call):
  Call sites declare a task class — what kind of work a call is, never a model. Routes map
  a class to a tier, and the tier map resolves a tier to a model for the active vendor.

  llm.model                string    Standard-tier shorthand for the active vendor: sets the
                                    model used by every class routed "standard", and wins over
                                    llm.<vendor>.model. Light and heavy tiers are unaffected —
                                    use llm.tiers.* to change those.
  llm.tiers.<vendor>.<tier>
                           string    Model serving one tier for one vendor. <vendor> is claude,
                                    codex, google, or local; <tier> is light, standard, heavy,
                                    or free. Outranks llm.<vendor>.lightModel and llm.model.
                                    "free" has no built-in model — a class routed free falls
                                    through to light until you set one here.
                                      n-dx config llm.tiers.claude.light claude-haiku-5-5
                                    The claude heavy tier and review default, claude-opus-5-6,
                                    need 30-day data retention. Zero-data-retention orgs pin
                                    claude-opus-5-5 in llm.tiers.claude.heavy and llm.reviewModel.
  llm.routes.<class>       string    Tier a task class resolves to: light, standard, heavy, or
                                    free. Overrides the built-in default for that class.
                                    <class> may be exact ("prd.rename") or a glob prefix
                                    ("prd.*", "*"); an exact match wins over a glob, and among
                                    globs the longest prefix wins.
                                      n-dx config llm.routes.agent.execute heavy
                                      n-dx config "llm.routes.prd.*" standard
  Known task classes (<class> above), with the tier each routes to by default:
    hench        agent.execute (standard)      git.commit-message (light)
                 context.summarize (light)     context.distill (standard)
    rex          prd.propose (standard)        prd.consolidate-check (light)
                 prd.decompose (light)         prd.rename (light)
                 prd.merge (light)             prd.assess (light)
                 prd.modify (standard)         prd.clarify (light)
                 prd.spec (standard)           prd.smart-add (standard)
                 prd.restructure (standard)
    sourcevision code.classify (light)         zone.enrich-scan (light)
                 zone.enrich-deep (standard)   zone.meta-eval (standard)
                 finding.judge (light)         zone.judge (light)
    web          sourcevision.ask (standard)   app.read (light)
  code.classify, finding.judge and zone.judge are judgments: with TYPESAFE_API_KEY set
  they go to TypeSafe Jev, and a route of "typesafe" names that explicitly.
  Setting a route for a class not listed here still works — it may be a glob, or a
  class a newer n-dx defines — but ndx says so, and suggests the closest match.

    Effort-only: agent.review (review model comes from llm.<vendor>.reviewModel)

  llm.effort.<class>       string    Thinking effort: none, minimal, low, medium, high, xhigh,
                                    max, or ultra. Uses the same exact-then-glob rules as routes.
                                    Support depends on the model and client. Unsupported values
                                    warn and leave the client default unchanged.
  llm.escalation.enabled   boolean   Retry a failed light-tier call once on the standard tier,
                                    with the validation error appended (default: true).
  llm.escalation.maxSteps  number    How many escalation steps a call may take (default: 1).
                                    0 disables escalation without clearing the config.

Local server preflight error codes:
  NDX_LOCAL_PREFLIGHT_HTTP_ERROR     Server is reachable but returned a non-200 response
  NDX_LOCAL_PREFLIGHT_CONNECT_ERROR  Cannot connect to the local server

Claude preflight error codes:
  NDX_CLAUDE_PREFLIGHT_NOT_INSTALLED  Claude CLI is not installed; install it before retrying
  NDX_CLAUDE_PREFLIGHT_NOT_ON_PATH    Configured Claude command is not resolvable on PATH
  NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED  Claude CLI is present but needs authentication
  NDX_CLAUDE_PREFLIGHT_NO_KEY         llm.claude.auth is "api" and no key may be used (ndx config credentials.claude)
  NDX_CLAUDE_PREFLIGHT_INVOKE_FAILED  Claude appears authenticated/installed, but ndx cannot launch a usable executable

Codex preflight error codes:
  NDX_CODEX_PREFLIGHT_AUTH_FAILED  Codex CLI rejected the credential (expired or not logged in); run codex login
  NDX_CODEX_PREFLIGHT_NO_KEY       llm.codex.auth is "api" and no key may be used (ndx config credentials.codex)

Google preflight error codes:
  NDX_GOOGLE_PREFLIGHT_NO_KEY           No GEMINI_API_KEY env var, llm.google.api_key, or stored key (ndx config credentials.google)
  NDX_GOOGLE_PREFLIGHT_INVALID_KEY_FORMAT  Key does not match expected format (starts with "AIza" or "AQ", ≥30 chars)
  NDX_GOOGLE_PREFLIGHT_AUTH_FAILED      Gemini API rejected the key (HTTP 400 or 403)
  NDX_GOOGLE_PREFLIGHT_HTTP_ERROR       Gemini API returned an unexpected HTTP error
  NDX_GOOGLE_PREFLIGHT_CONNECT_ERROR    Could not connect to the Gemini API
  NDX_GOOGLE_PREFLIGHT_FAILED           Preflight failed with no more specific cause

Feature toggles (.n-dx.json — managed via web UI or ndx config):
  features.sourcevision.ask         boolean   Ask page and Explain buttons; each question is one LLM call (default: true)
  features.rex.showTokenBudget      boolean   Show token budget on task items (default: false)
  features.rex.placementDraft       boolean   "Draft with the model" in an Inbox change's placement form;
                                              each draft is one LLM call (default: false)
  features.hench.runVerdict         boolean   Verdict banner on a task whose latest run did not complete (default: true)
  features.hench.readyNext          boolean   Live's Ready next: tracks of ready tasks that can run side by side (default: true)
  features.git.failForward          boolean   Commit at the end of every run, loop iteration and settings change (default: false)
  features.git.autoCommitGenerated  boolean   Commit a tree whose every change came from one tool (default: false)
  features.git.branchHealth         boolean   Health strip on each Workspaces card (default: true)
  features.web.sidecar              boolean   The Sidecar drawer: vendor CLI conversations from the dashboard (default: true)

Sourcevision settings (.n-dx.json):
  sourcevision.thirdParty  array     Globs of copied-in third-party code, left out of zones,
                                     classification, the call graph and migration totals
                                     ("!glob" denies; edit the file, ndx config cannot set it)
  sourcevision.mirrors     object    Mirrored folders: {"edit/": "app/"} sets a pair, {"edit/": false}
                                     denies one (edit the file, ndx config cannot set it)
  sourcevision.zones.pins  object    Override zone assignments: {"file/path.ts": "zone-id"}
  sourcevision.zones.mergeThreshold
                           number    Min zone size for small-zone merge (default: 3)
  sourcevision.ask.timeoutMs
                           number    Wall-clock budget for one dashboard Ask request,
                                     in ms (default: 120000). A request that exceeds
                                     it fails as a named timeout rather than hanging.

CLI settings (.n-dx.json):
  cli.name                 string    The project's installed CLI command name.
                                     Auto-detected from the package.json bin field
                                     by ndx init (first bin key, or the package name
                                     for a string bin). Defaults to "n-dx" when no
                                     bin field exists. Set manually to override
                                     detection — a set value is never overwritten
                                     by ndx init.
                                     Example: n-dx config cli.name myapp
  cli.claudePath           string    Path to the Claude Code CLI binary (optional).
                                     Overrides all discovery heuristics (PATH, nvm,
                                     Homebrew, etc.). Set this when claude is installed
                                     in a non-standard location and ndx init cannot
                                     locate it automatically. The value is NOT validated
                                     on set. Stored in .n-dx.local.json; ndx init never
                                     runs one from the shared .n-dx.json, which reads as
                                     a trust finding.
                                     Example: n-dx config cli.claudePath /usr/local/bin/claude
  cli.timeoutMs            number    Global command timeout in milliseconds.
                                     Default: 1800000 (30 minutes). Commands that exceed
                                     this limit are terminated with an error suggesting how
                                     to raise the limit. Set to 0 to disable the global
                                     timeout entirely.
                                     Exceptions: "work" and "self-heal" default to 14400000
                                     (4 hours); "start", "web", "dev", "mcp", "rex mcp",
                                     "sv mcp|serve", "graview serve" and "graview mcp" are
                                     servers: neither a default nor this limit applies, only
                                     cli.timeouts.<command> (keyed on the top-level command,
                                     e.g. cli.timeouts.graview, which bounds every graview
                                     subcommand).
                                     Validation: must be a non-negative integer.
                                     Example: n-dx config cli.timeoutMs 3600000
  cli.timeouts.<command>   number    Per-command timeout override in milliseconds.
                                     Overrides cli.timeoutMs for the named command.
                                     0 = no timeout for that command.
                                     Validation: must be a non-negative integer.
                                     Examples:
                                       n-dx config cli.timeouts.work 7200000
                                       n-dx config cli.timeouts.analyze 300000
                                       n-dx config cli.timeouts.start 0

Self-heal settings (.n-dx.json):
  selfHeal.autoConfirm     boolean   Bypass the pre-execution confirmation
                                    prompt for every 'ndx self-heal' run
                                    (default: false). When true, the prompt
                                    is skipped without reading stdin — useful
                                    for scheduled / CI runs.
                                    Precedence: --auto and --yes always win
                                    over this setting (flag=true overrides
                                    config=false, and flag absence does not
                                    cancel config=true). When the prompt is
                                    bypassed via config, self-heal logs
                                    '(bypassed prompt via selfHeal.autoConfirm
                                    config)' so the source is auditable.
                                    Example: n-dx config selfHeal.autoConfirm true

Agent settings (.n-dx.json):
  agent.promptFile         string    Markdown file whose text is appended to the
                                    system prompt of every n-dx agent ('work' runs,
                                    their reviewers, the Sidecar), relative to the
                                    project root and inside it (default:
                                    .ndx/agent-prompt.md, or .n-dx-agent-prompt.md
                                    on the legacy layout). Absent or empty: no
                                    change. Agents receive at most 32 KB of it

Sandbox settings (.n-dx.local.json, this machine only):
  sandbox.mode             string    "on" (default) runs agent commands inside the OS
                                    sandbox; "off" runs them with your full user
                                    permissions. Unattended runs (--auto, --loop,
                                    dashboard starts) refuse to start where no sandbox
                                    is usable, Windows included, until this is "off".
                                    Never read from a tracked file. NDX_SANDBOX=off
                                    does the same for one command
  sandbox.network          string    "loopback" (default), "none" or "allow": network
                                    reach for sandboxed agent commands. "loopback"
                                    is localhost only; on macOS it reaches every
                                    local listener

Web dashboard settings (.n-dx.json):
  web.port                 number    Dashboard server port (default: 3117)
  web.auth                 boolean   Require the per-user dashboard token on the hub
                                    and dashboard servers (default: true).
                                    'ndx start' creates <ndx home>/auth.token and prints
                                    a one-time sign-in URL (never the token); false,
                                    or --no-auth, runs the servers without it.
                                    Stored in .n-dx.local.json (or set web.auth in
                                    <ndx home>/config.json for every project); a
                                    false in .n-dx.json is ignored with a warning
  web.sidecarGithubReads   boolean   Let the Sidecar and branch health run gh with your login,
                                    without a network-read card (default: false).
                                    Stored in .n-dx.local.json, as Settings › Project
                                    saves it; a true committed in .n-dx.json applies
                                    only once the repository is trusted
  web.mode                 string    "here" makes 'ndx start' run the single-project
                                    server that owns the port; "hub" registers with
                                    the per-user hub (served at /p/<id>/) — the
                                    default, so this key only has to be set to
                                    opt out

Experimental settings (.n-dx.json) — BETA, off by default:
  experimental.posixFreezeTreeKill
                           boolean   BETA. On POSIX, when a command hits its
                                    timeout, freeze its whole process tree with
                                    SIGSTOP and verify every process is stopped
                                    before killing it — so nothing can fork its
                                    way out from under the kill. Default: false.
                                    NOT RIGOROUSLY TESTED: the unit coverage
                                    injects its seams, and its behaviour against
                                    real POSIX processes is not yet proven in CI.
                                    The default path (signal, then sweep the
                                    process table) has far more mileage.
                                    No effect on Windows, which has no way to
                                    pause a process from pure JS.
                                    Equivalent one-off: NDX_POSIX_FREEZE_KILL=1
                                    Example: n-dx config experimental.posixFreezeTreeKill true

Extension settings (<ndx home>/config.json and .n-dx.json):
  extensions.<name>.<key>  any       A setting of the installed extension <name>.
                                    The user config and the project config each
                                    hold a section; the project's wins key by key.
                                    Written to .n-dx.json, or to the user config
                                    with --user. Checked against the extension's
                                    configSchema when it declares one; a typed
                                    property is coerced to the schema's type.
                                    The merged section is the file the extension
                                    finds at NDX_EXTENSION_CONFIG.

Language detection override (.n-dx.json):
  language                 string    Primary project language (default: "auto")
                                    Valid values: typescript, javascript, go, swift, python, csharp, java, php, auto
                                    When set to a specific language, overrides
                                    marker-based auto-detection in sourcevision.
                                    Use "auto" (or omit) to use the detection chain.

Project config (.n-dx.json):
  Place a .n-dx.json file at the project root to override package settings.
  Uses the same package-scoped keys (rex, hench, web, claude, llm). Project config
  takes precedence over individual package configs. Deep merges nested objects;
  arrays are replaced entirely. Example:

    {
      "rex":    { "validate": "pnpm typecheck" },
      "hench":  { "model": "opus", "guard": { "commandTimeout": 60000 } },
      "web":    { "port": 4000 },
      "claude": { "cli_path": "/usr/local/bin/claude" },
      "llm":    { "vendor": "claude" }
    }

Local overrides (.n-dx.local.json):
  Place a .n-dx.local.json file at the project root for machine-specific
  settings (e.g. CLI paths with absolute locations). This file is gitignored
  by default (added during ndx init) so each developer can have their own
  settings without conflicts. Deep-merged over .n-dx.json (local wins).

  Machine-specific keys (claude.cli_path, llm.claude.cli_path, llm.codex.cli_path)
  and web.auth are automatically written to .n-dx.local.json instead of
  .n-dx.json. A cli_path in .n-dx.json applies only once the repository is
  trusted; web.auth there is ignored.

Credentials (per-user, not per-project):
  credentials [dir]        Show each credential's backend, source in effect and
                           fingerprint, and each vendor's auth mode and key source
                           for the project in dir (default: here). Never prints a value.
  credentials.typesafe     Store the TypeSafe (Jev) key: hidden prompt on a terminal,
                           --stdin to read a piped value, --unset to remove it.
                           A value on the command line works but lands in shell
                           history and the process list. An exported
                           TYPESAFE_API_KEY still wins over the stored key.
  credentials.claude       Store a vendor API key (same input rules). It is used
  credentials.codex        only under llm.<vendor>.auth api: storing a key never
  credentials.google       moves a vendor off its CLI login. Google (no CLI) uses
                           it under auto too. A configured or exported key wins.
  credentials.<name> --helper "<cmd>"
                           Store a password-manager command instead of a value,
                           e.g. --helper "op read op://vault/item/field". It runs
                           without a shell when the key is needed; its one line
                           of output is the value, kept for the process (a
                           failure is retried after 60 s). Quoting as in a
                           shell, with no expansion; | ; & > < $( and backticks
                           are refused, and so is bash -c or node -e: an
                           interpreter needs a script to run.

Vendor auth (llm.<vendor>.auth, written to .n-dx.local.json):
  auto (default)           API when a key is configured or exported, else the CLI
                           login; a key held only in the credential store is unused
  cli                      The vendor CLI login; no API key is used or passed on
  api                      An API key from config, the environment or the store;
                           a run with none stops with an error
  hench.provider (cli|api) still chooses hench's loop; hench refuses provider=api
  under auth cli, and under auto with only a stored key.

Options:
  --json                   Output as JSON
  --stdin                  With credentials.<name>: read the value from stdin
  --unset                  With credentials.<name>: remove the stored value
  --test                   With credentials.typesafe: make one request and report ok,
                           rejected or unreachable with the key's fingerprint
  --helper "<cmd>"         With credentials.<name>: store a helper command (above)
  --check                  With credentials: run each helper to fingerprint its value
  --import                 With credentials: move API keys from .n-dx.local.json to the
                           store without asking
  --force                  Skip validation when setting claude/llm/extensions config values
  --user                   Write an extensions.<name>.<key> value to the user config
                           (<ndx home>/config.json) instead of .n-dx.json
  --test-connection        Test configured claude.api_key and/or claude.cli_path
  --help, -h               Show this help

Type coercion:
  Values are automatically coerced to match the existing type:
  - Numbers: string is parsed as a number (errors if not a valid number)
  - Booleans: accepts "true" or "false"
  - Arrays: comma-separated values (e.g. "npm,git,pnpm")
  - Strings: kept as-is

Examples:
  n-dx config                                  Show all settings
  n-dx config rex.project                      Get the project name
  n-dx config hench.models.claude opus         Pin the agent's Claude model
  n-dx config hench.maxTurns 100               Set max turns (coerced to number)
  n-dx config hench.guard.allowedCommands \\
    "npm,git,pnpm,tsc"                         Set allowed commands (coerced to array)
  n-dx config rex.validate "pnpm typecheck"    Set validation command
  n-dx config rex.budget.tokens 500000         Set token budget to 500k
  n-dx config rex.budget.cost 10               Set cost budget to $10
  n-dx config rex.budget.abort true            Abort operations when exceeded
  n-dx config rex.attribution none             Stamp PRD writes with no author
  n-dx config claude.cli_path /usr/local/bin/claude
                                               Set Claude CLI binary path (validates path)
  n-dx config claude.cli_path /path --force    Set without validation
  n-dx config claude.api_endpoint https://proxy.example.com
                                               Set custom API endpoint
  n-dx config claude.model claude-opus-5-6     Set default model for API calls
  n-dx config llm.vendor claude                Set active LLM vendor to Claude
  n-dx config llm.vendor codex                 Set active LLM vendor to Codex
  n-dx config llm.vendor google                Set active LLM vendor to Google (Gemini)
  n-dx config llm.vendor local                 Set active LLM vendor to local (LM Studio)
  n-dx config llm.local.host 192.168.1.10      Set local server host (default: localhost)
  n-dx config llm.local.port 1234              Set local server port (default: 1234)
  n-dx config llm.local.model qwen2.5-14b      Set local model ID (optional)
  n-dx config llm.local.timeoutMs 7200000      Allow 2 hours per local request (0 = no limit)
  n-dx config llm.local.maxRetries 10          Wait longer for a restarting local server
  n-dx config llm.local.maxFormatRetries 5     Resend malformed model replies more often
  n-dx config credentials                      Show stored credentials (no values)
  n-dx config credentials.typesafe             Store the Jev key (hidden prompt)
  n-dx config credentials.claude               Store a Claude API key (hidden prompt)
  n-dx config llm.claude.auth api              Use the API key, from any source
  n-dx config llm.claude.auth cli              Use the claude CLI login only
  n-dx config llm.claude.model claude-opus-5-6 Set Claude model (llm namespace)
  n-dx config llm.codex.cli_path /usr/local/bin/codex
                                               Set Codex CLI path
  n-dx config llm.autoFailover true            Enable automatic model/vendor failover
  n-dx config llm.autoFailover false           Disable automatic failover
  n-dx config features.rex.showTokenBudget true
                                               Enable token budget display on tasks
  n-dx config language go                      Set primary project language to Go
  n-dx config language auto                    Reset to auto-detection
  n-dx config selfHeal.autoConfirm true        Bypass the self-heal pre-execution prompt
  n-dx config selfHeal.autoConfirm false       Re-enable the self-heal pre-execution prompt
  n-dx config --test-connection                Test API key and/or CLI path
  n-dx config --json                           Show all settings as JSON
  n-dx config hench --json                     Show hench settings as JSON
  n-dx config claude --json                    Show Claude settings as JSON`;

// ── Arg parsing ──────────────────────────────────────────────────────────────

/** Parse CLI args into flags and positional args. */
function parseArgs(args) {
  const flags = {};
  const positional = [];

  for (const arg of args) {
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        flags[arg.slice(2)] = "true";
      }
    } else if (arg === "-h") {
      flags.help = "true";
    } else {
      positional.push(arg);
    }
  }

  return { flags, positional };
}

/**
 * True when `arg` names a config key rather than a directory.
 *
 * The single-positional grammar is ambiguous — `n-dx config [dir]` and
 * `n-dx config <key>` occupy the same slot — so something has to break the tie.
 * Existence on disk alone is the wrong tiebreaker: in a project that happens to
 * contain a `hench/` subdirectory, `n-dx config hench` resolved to that
 * directory, silently discarded the key, and reported "No n-dx configuration
 * found" for a fully-initialized project.
 *
 * A known key wins instead, because a key is an exact match against a closed
 * set while a directory name is arbitrary. `./hench` and `../hench` remain
 * unambiguous ways to ask for the directory: their first dot sits at index 0,
 * so the root segment is empty and never matches a section.
 *
 * @param {string} arg
 * @returns {boolean}
 */
export function isConfigKey(arg) {
  if (arg === "language") return true;
  const dotIdx = arg.indexOf(".");
  const root = dotIdx === -1 ? arg : arg.slice(0, dotIdx);
  return PROJECT_SECTIONS.has(root) || Object.hasOwn(PACKAGES, root);
}

/** Resolve dir, keyArg, and valueArg from positional args. */
async function resolvePositionalArgs(positional) {
  let dir = process.cwd();
  let keyArg = positional[0];
  let valueArg = positional[1];

  if (positional.length >= 3) {
    dir = resolve(positional[positional.length - 1]);
    valueArg = positional[positional.length - 2];
    keyArg = positional[0];
  } else if (positional.length === 2) {
    if (await fileExists(resolve(positional[1]))) {
      dir = resolve(positional[1]);
      keyArg = positional[0];
      valueArg = undefined;
    }
  } else if (positional.length === 1) {
    if (!isConfigKey(positional[0]) && (await fileExists(resolve(positional[0])))) {
      dir = resolve(positional[0]);
      keyArg = undefined;
    }
  }

  return { dir, keyArg, valueArg };
}

// ── Config loading ───────────────────────────────────────────────────────────

/** Load all package configs and project-level overrides. */
async function loadAllConfigs(dir) {
  const projectConfig = await loadEffectiveProjectConfig(dir);
  const configs = {};
  const rawConfigs = {};

  for (const pkg of Object.keys(PACKAGES)) {
    const configPath = packageConfigPath(dir, pkg);
    if (await fileExists(configPath)) {
      try {
        const pkgConfig = await loadJSON(configPath);
        rawConfigs[pkg] = pkgConfig;
        configs[pkg] = projectConfig[pkg]
          ? deepMerge(pkgConfig, projectConfig[pkg])
          : pkgConfig;
      } catch (err) {
        configs[pkg] = { _error: err.message };
      }
    }
  }

  for (const section of PROJECT_SECTIONS) {
    if (projectConfig[section] && typeof projectConfig[section] === "object") {
      configs[section] = projectConfig[section];
    }
  }

  const extensions = deepMerge(
    plainObject((await loadUserConfig(resolveNdxHome()))[EXTENSIONS_SECTION]),
    plainObject(projectConfig[EXTENSIONS_SECTION]),
  );
  if (Object.keys(extensions).length > 0) configs[EXTENSIONS_SECTION] = extensions;
  else delete configs[EXTENSIONS_SECTION];

  // Expose the top-level language field (scalar, not a section object)
  if (typeof projectConfig.language === "string") {
    configs.language = projectConfig.language;
  }

  return { configs, rawConfigs, projectConfig };
}

/**
 * Resolve the same filtered environment as hench for a vendor CLI n-dx spawns
 * outside the agent loop (the cross-vendor reviewer, the auth and cli_path checks).
 * Config I/O and foundation loading stay in the spawn-exempt config module.
 * @param {string} dir
 * @param {"claude" | "codex"} vendor
 * @param {{ trust?: import("@n-dx/llm-client").RepoTrustStoreOptions, subject?: string, versionProbe?: boolean }} [options]
 *   `trust` relocates the repository-trust store (e.g. `{ ndxHome }`); callers
 *   that omit it use the user's real store. `subject` names the caller in the
 *   untrusted-allow warning (default "the reviewer CLI"). `versionProbe`: see
 *   {@link vendorEnvConfig}.
 * @returns {Promise<NodeJS.ProcessEnv>}
 */
export async function loadVendorCliEnv(dir, vendor, options = {}) {
  const { loadLLMConfig, resolveVendorCliEnv } = await import("@n-dx/llm-client");
  const envPolicy = await loadProjectEnvPolicy(dir);
  const llmConfig = await loadLLMConfig(dir);
  const policy = await applyRepoTrustToEnvPolicy(dir, envPolicy, options.trust, options.subject);
  return resolveVendorCliEnv(vendorEnvConfig(llmConfig, vendor, options.versionProbe), policy);
}

/**
 * `llmConfig` for `vendor`'s child environment. A `--version` probe needs no
 * credential, so there `llm.<vendor>.auth api` resolves as `cli`: the probe
 * neither fails for a missing key nor runs a key helper. `auto` and `cli` stay
 * as configured, so the probe still gets what the vendor's runs get.
 */
function vendorEnvConfig(llmConfig, vendor, versionProbe = false) {
  const config = { ...llmConfig, vendor };
  if (!versionProbe || llmConfig[vendor]?.auth !== "api") return config;
  return { ...config, [vendor]: { ...llmConfig[vendor], auth: "cli" } };
}

/**
 * {@link loadVendorCliEnv} for a vendor CLI check (auth preflight, cli_path
 * test). A check must still report on the binary when `hench.guard.env` is
 * malformed, so an unusable policy is named on stderr and llm-client's
 * `repoEnvPolicy` applies: it drops only the malformed field and keeps every
 * valid deny list, the user's local one included — never the parent environment.
 * @param {string} dir
 * @param {"claude" | "codex"} vendor
 * @param {{ versionProbe?: boolean }} [options] see {@link vendorEnvConfig}
 * @returns {Promise<NodeJS.ProcessEnv>}
 */
async function loadVendorCheckEnv(dir, vendor, { versionProbe = false } = {}) {
  const subject = `the ${vendor} CLI check`;
  try {
    return await loadVendorCliEnv(dir, vendor, { subject, versionProbe });
  } catch (err) {
    // llm.<vendor>.auth "api" with no key: a credential problem the check
    // reports as one, not a malformed env policy.
    if (err?.reason === "auth") throw err;
    const { loadLLMConfig, repoEnvPolicy, resolveVendorCliEnv } = await import("@n-dx/llm-client");
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`hench.guard.env is not a usable policy (${reason}); ${subject} ignores the malformed field.`);
    return resolveVendorCliEnv(vendorEnvConfig(await loadLLMConfig(dir), vendor, versionProbe), repoEnvPolicy(dir));
  }
}

/** Directories already warned about, so a loop of reviews warns once. */
const warnedUntrustedEnvAllow = new Set();

/**
 * Drop repository-supplied `guard.env.allow` entries unless the user trusts
 * this checkout. The user's own `.n-dx.local.json` entries always apply (unless
 * git tracks that file, when they are the repository's), as in
 * hench's agent shell (`applyRepoTrust`) and llm-client's `repoCommandEnv`.
 * `deny` is kept: it only narrows. "Not trusted" is
 * `evaluateRepoTrust(...).restricted` (untrusted or changed), which is also
 * the state of any checkout with an unaccepted `env-allow-added` finding.
 * Loaded dynamically: config.js may not import packages statically.
 */
async function applyRepoTrustToEnvPolicy(dir, envPolicy, trust, subject = "the reviewer CLI") {
  if (!envPolicy?.allow?.length) return envPolicy;
  const { evaluateRepoTrust } = await import("@n-dx/llm-client");
  const evaluation = evaluateRepoTrust(dir, trust);
  if (!evaluation.restricted) return envPolicy;
  // A local file the repository commits is its config: restricted, none of it applies.
  const localAllow = evaluation.config.localConfigTracked ? [] : await loadLocalEnvAllow(dir);
  const dropped = envPolicy.allow.filter((entry) => !localAllow.includes(entry));
  if (dropped.length && !warnedUntrustedEnvAllow.has(dir)) {
    warnedUntrustedEnvAllow.add(dir);
    const finding = evaluation.findings.find((f) => f.code === "env-allow-added");
    console.warn(
      `Ignoring repository guard.env.allow (${dropped.join(", ")}) for ${subject}: ` +
      `this checkout is ${evaluation.state}` +
      (finding ? ` (finding: ${finding.code})` : "") +
      ". Run 'ndx trust accept .' to apply it.",
    );
  }
  const { allow: _ignored, ...rest } = envPolicy;
  return localAllow.length ? { ...rest, allow: localAllow } : rest;
}

/** `hench.guard.env.allow` from the user's git-ignored `.n-dx.local.json`, which the repository does not ship. */
async function loadLocalEnvAllow(dir) {
  const allow = (await loadLocalConfig(dir))?.hench?.guard?.env?.allow;
  return Array.isArray(allow) ? allow.filter((entry) => typeof entry === "string") : [];
}

/**
 * Whether readers of the checkout's tracked config should clamp what they
 * read: the repository's execution config deviates from the baseline and the
 * user has not accepted its current digest. Same decision as hench's
 * `applyRepoTrust` and llm-client's loaders, through the same function.
 * Loaded dynamically: config.js may not import packages statically.
 *
 * @param {string} dir
 * @param {import("@n-dx/llm-client").RepoTrustStoreOptions} [trust]
 * @returns {Promise<boolean>}
 */
export async function isRepoRestricted(dir, trust) {
  const { isRepoRestricted: restricted } = await import("@n-dx/llm-client");
  return restricted(dir, trust);
}

/** The project's `hench.guard.env` policy, `.hench/config.json` merged with `.n-dx.json`. */
async function loadProjectEnvPolicy(dir) {
  const { configs, projectConfig } = await loadAllConfigs(dir);
  return configs.hench?.guard?.env ?? projectConfig.hench?.guard?.env;
}

/**
 * Environment for the reviewer's shell test command. Built by llm-client's
 * `repoCommandEnv`, the one builder for repository-owned commands: the
 * project's `hench.guard.env` policy with none of a vendor CLI's
 * authentication exceptions, and the repository's own `allow` entries only
 * once the checkout is trusted.
 *
 * `repoCommandEnv` skips a malformed policy list without saying so, so the
 * policy is compiled here first; when that fails, only malformed fields
 * are ignored and valid user denies still apply and `policyError` says why, so the caller can report it.
 * Never returns the unfiltered parent environment.
 *
 * @param {string} dir
 * @param {{ trust?: import("@n-dx/llm-client").RepoTrustStoreOptions }} [options]
 *   `trust` relocates the repository-trust store; omitted, the user's real one.
 * @returns {Promise<{ env: NodeJS.ProcessEnv; policyError?: string }>}
 */
export async function loadShellTestEnv(dir, options = {}) {
  const { compileEnvPolicy, repoCommandEnv } = await import("@n-dx/llm-client");
  try {
    compileEnvPolicy(await loadProjectEnvPolicy(dir));
  } catch (err) {
    return {
      env: repoCommandEnv(dir, { trust: options.trust }),
      policyError: err instanceof Error ? err.message : String(err),
    };
  }
  return { env: repoCommandEnv(dir, { trust: options.trust }) };
}

// ── Test connection handler ──────────────────────────────────────────────────

/**
 * The Claude settings in force, resolving `llm.claude.<field>` over the legacy
 * top-level `claude.<field>` one field at a time. Returns undefined when
 * neither location sets anything.
 *
 * Delegates to `resolveClaudeConfig` (@n-dx/llm-client) — the one
 * implementation of the per-field rule, also used by `loadLLMConfig`,
 * `GET /api/llm/config` and `GET /api/ndx-config` — so the CLI cannot
 * disagree with them about which value wins. config.js is the spawn-exempt
 * orchestration script and may not *statically* import packages
 * (`domain-isolation.test.js`), so this loads it the same way the
 * vendor-preflight and `runAuthCheck` paths already do: `await import(...)`.
 *
 * Reading only `configs.claude` worked while `ndx config llm.claude.<field>`
 * mirrored its value into the legacy key. That mirror is gone, so a reader
 * that does not resolve both locations now reports a project configured under
 * `llm.claude.*` as having no Claude configuration at all.
 */
async function resolveClaudeSettings(configs) {
  const { resolveClaudeConfig } = await import("@n-dx/llm-client");
  return resolveClaudeConfig(configs?.llm?.claude, configs?.claude).config;
}

/**
 * Handle --test-connection mode.
 *
 * Reads Claude settings through llm-client's `loadLLMConfig`, not the raw
 * merged config: this call sends the API key, and a shared `.n-dx.json`
 * `api_endpoint` may choose its destination only once the repository is
 * trusted (llm-client `credential-routing.ts`). The key is the one the API
 * provider would send (`resolveVendorApiKey`): under `llm.claude.auth api` it
 * may come from the credential store; under `cli` none is tested. The key
 * value is never printed.
 */
async function handleTestConnection(dir) {
  const { loadLLMConfig, resolveVendorAuth } = await import("@n-dx/llm-client");
  const llmConfig = await loadLLMConfig(dir);
  const claudeConfig = llmConfig.claude ?? {};
  const auth = resolveVendorAuth(LLM_VENDOR.CLAUDE, llmConfig);
  const apiKey = auth.mode === "api" ? auth.key?.value : undefined;
  if (Object.keys(claudeConfig).length === 0 && !apiKey && !auth.storedKeyHeld) {
    console.error(
      "No Claude configuration set. Run 'claude login', or use 'ndx config credentials.claude' for a key or 'ndx config claude.cli_path <path>' for the binary first.",
    );
    process.exit(1);
  }

  let tested = false;
  let hasFailure = false;

  if (apiKey) {
    tested = true;
    const result = await testApiConnection(
      apiKey,
      claudeConfig.api_endpoint,
      claudeConfig.model,
    );
    if (result.ok) {
      const endpoint = claudeConfig.api_endpoint || "https://api.anthropic.com";
      console.log(
        `Testing API key... ✓ API key is valid (endpoint: ${endpoint}).`,
      );
    } else {
      console.error("Testing API key... ✗ " + result.error);
      hasFailure = true;
    }
  } else if (auth.auth !== "api" && (auth.storedKeyHeld || claudeConfig.api_key)) {
    // auto never selects the API for a store-only key; cli never uses a key.
    console.error(
      `llm.claude.auth is "${auth.auth}": the API key is not used, so it is not tested. ` +
        "Set 'ndx config llm.claude.auth api' to use and test it.",
    );
  } else if (auth.auth === "api") {
    console.error("Testing API key... ✗ " + auth.apiRefusal.message);
    hasFailure = true;
    tested = true;
  }

  if (claudeConfig.cli_path) {
    tested = true;
    const result = await testCliPath(claudeConfig.cli_path, dir, LLM_VENDOR.CLAUDE);
    if (result.ok) {
      console.log(
        "Testing CLI path... ✓ " + (result.version || "CLI is available."),
      );
    } else {
      console.error("Testing CLI path... ✗ " + result.error);
      hasFailure = true;
    }
  }

  if (!tested) {
    console.error("No API key or claude.cli_path to test.");
    process.exit(1);
  }
  if (hasFailure) {
    process.exit(1);
  }
}

// ── SET mode handlers ────────────────────────────────────────────────────────

/** Coerce and validate a value for a project-section or package config key. */
async function coerceAndValidateSetting(
  dir,
  pkg,
  settingPath,
  valueArg,
  keyArg,
  configs,
  flags,
) {
  const existing = getByPath(configs[pkg], settingPath, pkg);
  if (
    typeof existing === "object" &&
    existing !== null &&
    !Array.isArray(existing)
  ) {
    console.error(
      `Cannot set "${keyArg}" — it's an object. Set individual keys instead.`,
    );
    process.exit(1);
  }

  let coerced;
  try {
    coerced = coerceSettingValue(pkg, settingPath, valueArg, existing);
  } catch (err) {
    console.error(`Invalid value for "${keyArg}": ${err.message}`);
    process.exit(1);
  }

  // Validate section-specific settings (skip with --force)
  if (flags.force !== "true") {
    const validator = getValidator(pkg, settingPath);
    if (validator) {
      try {
        await validator(coerced, dir);
      } catch (err) {
        console.error(`Invalid value for "${keyArg}": ${err.message}`);
        console.error("  Use --force to set this value anyway.");
        process.exit(1);
      }
    }
  }

  return coerced;
}

/**
 * Run vendor auth preflight when setting llm.vendor.
 *
 * When `soft` is true (the `--soft-preflight` flag, used by `ndx init`), a failed
 * preflight is downgraded from a fatal abort to a visible warning: the failure
 * detail + remediation are printed, then the caller is allowed to persist the
 * vendor anyway. This lets init record the user's chosen vendor (so it applies to
 * all later commands) even before auth is configured — the auth error then surfaces
 * clearly at actual use rather than silently reverting to the Claude default.
 */
async function runLLMVendorPreflight(dir, coerced, configs, soft = false) {
  const currentLLM =
    configs.llm && typeof configs.llm === "object" ? configs.llm : {};
  const llmForPreflight = { ...currentLLM, vendor: coerced };

  // Local vendor requires a running HTTP server. During soft-preflight (used
  // by `ndx init` and `ndx config llm.vendor local`), skip the connectivity
  // check — the server doesn't need to be running at config time, only at
  // execution time. Print an info line reminding the user to start it before
  // `ndx work`.
  if (coerced === LLM_VENDOR.LOCAL && soft) {
    const { dim } = await import("./cli-brand.js");
    const host = llmForPreflight?.local?.host || "localhost";
    const port = llmForPreflight?.local?.port || 1234;
    console.error(dim(`  Local vendor configured. Start your local server at http://${host}:${port} before running 'ndx work'.`));
    return;
  }

  const preflight = await runVendorAuthPreflight(dir, coerced, llmForPreflight);
  if (!preflight.ok) {
    await printVendorPreflightFailure(coerced, preflight, llmForPreflight);
    if (!soft) {
      process.exit(1);
    }
    console.error(
      `Proceeding anyway — "${coerced}" is set but its auth was not validated. ` +
        `Resolve the issue above, then re-run any ndx command to use ${coerced}.`,
    );
  }
}

/**
 * Delete `[section, settingPath]` entries from the shared `.n-dx.json`.
 *
 * Returns the dotted keys that were actually present and removed. Emptied
 * objects are pruned so the file does not accumulate `{}`. The file is only
 * rewritten when something was removed.
 *
 * @param {string} dir
 * @param {Array<[string, string]>} entries
 * @returns {Promise<string[]>}
 */
async function removeFromSharedConfig(dir, entries) {
  const sharedPath = projectConfigPath(dir, PROJECT_CONFIG_FILE);
  if (!(await fileExists(sharedPath))) return [];
  const shared = await loadProjectConfigFile(dir, PROJECT_CONFIG_FILE);
  const removed = [];
  for (const [section, settingPath] of entries) {
    const container = shared[section];
    if (!container || typeof container !== "object") continue;
    const keys = splitSettingPath(settingPath, section);
    let node = container;
    for (const key of keys.slice(0, -1)) {
      node = node?.[key];
      if (!node || typeof node !== "object") break;
    }
    const leaf = keys[keys.length - 1];
    if (node && typeof node === "object" && leaf in node) {
      delete node[leaf];
      removed.push(`${section}.${settingPath}`);
    }
    pruneEmpty(shared, section);
  }
  if (removed.length > 0) {
    await saveProjectJSON(sharedPath, shared);
  }
  return removed;
}

/** Remove `obj[key]` when it is an object with no remaining keys, recursively. */
function pruneEmpty(obj, key) {
  const value = obj[key];
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  for (const child of Object.keys(value)) pruneEmpty(value, child);
  if (Object.keys(value).length === 0) delete obj[key];
}

/** Report the shared-file keys {@link removeFromSharedConfig} removed in favour of the local file. */
function printMovedToLocalConfig(dir, removed) {
  if (removed.length === 0) return;
  console.log(
    `  → moved ${removed.join(", ")} out of ${projectConfigLabel(dir, PROJECT_CONFIG_FILE)}`
    + ` into ${projectConfigLabel(dir, LOCAL_CONFIG_FILE)}`,
  );
}

/** Handle SET mode for a project-level section (claude, llm, web, features). */
async function handleSetProjectSection(
  dir,
  pkg,
  settingPath,
  keyArg,
  valueArg,
  configs,
  flags,
) {
  // A legacy `claude.<field>` write redirects to `llm.claude.<field>` — only
  // the storage location moves. Validation still keys off "claude" so
  // `CLAUDE_VALIDATORS` (which — unlike `LLM_VALIDATORS` — covers all of
  // cli_path/api_key/api_endpoint/model) keeps running exactly as it did
  // before the redirect existed.
  const legacyClaudeWrite = pkg === "claude";
  const storagePkg = legacyClaudeWrite ? "llm" : pkg;
  const storageSettingPath = legacyClaudeWrite ? `claude.${settingPath}` : settingPath;
  const isVendorWrite = pkg === "llm" && settingPath === "vendor";

  if (!configs[storagePkg]) configs[storagePkg] = {};

  const coerced = await coerceAndValidateSetting(
    dir,
    pkg,
    settingPath,
    valueArg,
    keyArg,
    configs,
    flags,
  );

  // Vendor auth preflight for llm.vendor. `--soft-preflight` (used by `ndx init`)
  // downgrades a failed preflight from a fatal abort to a warning so the chosen
  // vendor is still persisted. `--no-preflight` (used by `ndx init --no-llm`)
  // skips it: the preflight spawns the vendor CLI or calls the vendor's API.
  if (isVendorWrite && flags["no-preflight"] !== "true") {
    await runLLMVendorPreflight(dir, coerced, configs, flags["soft-preflight"] === "true");
  }

  // Advisory did-you-mean for routing keys. A mistyped class is accepted by
  // the validator on purpose (globs and newer classes must work), so without
  // this the write succeeds, matches nothing, and the user sees no signal.
  if (pkg === "llm") {
    const classNote = describeUnknownTaskClass(settingPath);
    if (classNote) console.error(classNote);
  }

  // A vendor key belongs to the per-user credential store, not a config file.
  const keyVendor = vendorOfApiKey(`${storagePkg}.${storageSettingPath}`);
  if (keyVendor) {
    await storeVendorApiKey(dir, keyVendor, coerced, keyArg);
    return;
  }

  setByPath(configs[storagePkg], storageSettingPath, coerced, storagePkg);

  const targetFile = isLocalProjectSetting(storagePkg, storageSettingPath)
    ? LOCAL_CONFIG_FILE
    : PROJECT_CONFIG_FILE;
  const configPath = projectConfigPath(dir, targetFile);
  if (targetFile === LOCAL_CONFIG_FILE) {
    const status = await localConfigTrackedStatus(dir);
    if (status.tracked) {
      const label = projectConfigLabel(dir, LOCAL_CONFIG_FILE);
      const reason = status.reason;
      if (storageSettingPath.split(".").at(-1) === SECRET_SETTING_LEAF) {
        throw new Error(`Refusing to write a credential to ${label}: ${reason}. Untrack the local config before storing credentials.`);
      }
      if (storagePkg === "sandbox") {
        throw new Error(
          `${label} is repository config (${reason}), and a sandbox setting there is ignored: a repository cannot switch the sandbox off. ` +
            `Untrack ${label} (git rm --cached), or set NDX_SANDBOX in the environment.`,
        );
      }
      console.error(`Warning: ${label} is repository config (${reason}); this setting may be shared and execution settings remain trust-gated.`);
    }
  }
  const current = await loadProjectConfigFile(dir, targetFile);
  if (!current[storagePkg] || typeof current[storagePkg] !== "object") {
    current[storagePkg] = {};
  }

  const oldVendor = isVendorWrite ? current[storagePkg].vendor : undefined;
  setByPath(current[storagePkg], storageSettingPath, coerced, storagePkg);
  const warningMessages = isVendorWrite
    ? await resetStaleVendorModels(current[storagePkg], oldVendor, coerced)
    : [];

  // Writing `llm.claude.*` used to also mirror the value into the legacy
  // top-level `claude.*` key. That mirror is gone: every reader now resolves
  // the two locations per field (`resolveClaudeConfig` in @n-dx/llm-client), so
  // the legacy copy bought nothing and cost a second place for the same setting
  // to be wrong. Existing `claude.*` values are deliberately left where they
  // are — they are still read until 1.0.0.

  // Write back to the appropriate file (local or project). A key is only ever
  // written to a file git will not commit — see describeKeyFileExposure.
  if (storageSettingPath.endsWith(SECRET_SETTING_LEAF)) {
    const exposure = describeKeyFileExposure(dir, configPath);
    if (exposure?.error) {
      console.error(exposure.error);
      process.exit(1);
    }
    if (exposure?.warning) console.error(exposure.warning);
  }
  await saveProjectJSON(configPath, current, { ownerOnly: targetFile === LOCAL_CONFIG_FILE });
  console.log(`${keyArg} = ${formatValue(coerced)}`);

  // `ndx config claude.<field>` itself is deprecated — surfaced on stderr,
  // like the other advisories here, so `--json` stdout stays parseable.
  if (legacyClaudeWrite) {
    console.error(
      `Note: "claude.${settingPath}" is deprecated. Wrote "llm.claude.${settingPath}" instead — ` +
        `use that key directly to avoid this note.`,
    );
  }

  // A local-only setting that already exists in the shared file was written
  // before this routing existed. Setting it again is the documented migration:
  // the value now lives in the local file, so the shared copy is stale at best
  // and a committed secret at worst. Remove it, and any legacy `claude.*` copy
  // of an `llm.claude.*` key along with it — this one still fires, because a
  // secret mirrored into the shared file by an older version must not be left
  // committed just because the mirror that put it there is gone. A committed
  // `llm.<vendor>.auth` or `web.sidecarGithubReads` is the repository's
  // setting, so it stays.
  const keepsSharedCopy = (storagePkg === "llm"
    && SHARED_COPY_KEPT_SUFFIXES.some((suffix) => storageSettingPath.endsWith(suffix)))
    || (Object.hasOwn(SHARED_COPY_KEPT_SETTINGS, storagePkg) && SHARED_COPY_KEPT_SETTINGS[storagePkg].has(storageSettingPath));
  if (targetFile === LOCAL_CONFIG_FILE && !keepsSharedCopy) {
    const sharedPaths = [[storagePkg, storageSettingPath]];
    if (storagePkg === "llm" && storageSettingPath.startsWith("claude.")) {
      sharedPaths.push(["claude", storageSettingPath.slice("claude.".length)]);
    }
    printMovedToLocalConfig(dir, await removeFromSharedConfig(dir, sharedPaths));
  }

  // Print warnings for cleared models
  for (const warning of warningMessages) {
    console.warn(`  ⚠ ${warning.split("\n").join("\n  ")}`);
  }

  if (isVendorWrite && (coerced === LLM_VENDOR.LOCAL || coerced === LLM_VENDOR.GOOGLE)) {
    await persistHenchApiProvider(dir, coerced);
  }
}

/**
 * Clear each CLI vendor's pinned model that a switch from `oldVendor` to
 * `newVendor` leaves stale. `llm` is the `llm` section about to be written;
 * the models are removed from it in place. Returns the warnings to print once
 * the write is done.
 */
async function resetStaleVendorModels(llm, oldVendor, newVendor) {
  if (oldVendor === newVendor) return [];
  const { isModelCompatibleWithVendor } = await import("@n-dx/llm-client");
  const warnings = [];
  // Each namespaced pin belongs to its own vendor, including when inactive.
  for (const vendor of [LLM_VENDOR.CLAUDE, LLM_VENDOR.CODEX]) {
    const model = llm[vendor]?.model;
    if (model !== undefined && (typeof model !== "string" || !isModelCompatibleWithVendor(vendor, model))) {
      delete llm[vendor].model;
      warnings.push(`Cleared llm.${vendor}.model: "${model}" is not compatible with ${vendor}.`);
    }
  }
  return warnings;
}

/**
 * Cascade: local and google vendors require API mode — no CLI binary exists.
 * Automatically persist hench.provider=api so `ndx work` never emits the
 * "vendor=local requires API mode — To persist: ndx config hench.provider api" hint.
 */
async function persistHenchApiProvider(dir, vendor) {
  const henchConfigPath = join(resolveLayout(dir).henchDir, "config.json");
  try {
    if (await fileExists(henchConfigPath)) {
      const henchConfig = await loadJSON(henchConfigPath);
      if (henchConfig.provider !== "api") {
        henchConfig.provider = "api";
        await saveJSON(henchConfigPath, henchConfig);
        console.log(`  → hench.provider = "api"  (${vendor} vendor requires API mode)`);
      }
    }
  } catch {
    // Best-effort — don't block the vendor write if hench config is missing or invalid.
  }
}

/** Handle SET mode for a package config (rex, hench). */
async function handleSetPackageConfig(
  dir,
  pkg,
  settingPath,
  keyArg,
  valueArg,
  configs,
  rawConfigs,
  flags,
) {
  if (!PACKAGES[pkg]) {
    console.error(
      `Unknown package "${pkg}". Available: ${[...Object.keys(PACKAGES), ...PROJECT_SECTIONS].join(", ")}`,
    );
    process.exit(1);
  }

  if (pkg === "sourcevision") {
    console.error(
      "Sourcevision manifest is read-only (generated by analysis).",
    );
    process.exit(1);
  }

  if (!configs[pkg]) {
    console.error(
      `Package "${pkg}" is not initialized. Run 'n-dx init' first.`,
    );
    process.exit(1);
  }

  if (configs[pkg]._error) {
    console.error(`Cannot load ${pkg} config: ${configs[pkg]._error}`);
    process.exit(1);
  }

  if (settingPath === "schema") {
    console.error("Cannot modify schema version.");
    process.exit(1);
  }

  const coerced = await coerceAndValidateSetting(
    dir,
    pkg,
    settingPath,
    valueArg,
    keyArg,
    configs,
    flags,
  );

  if (isLocalProjectSetting(pkg, settingPath)) {
    await setPackageSettingLocally(dir, pkg, settingPath, keyArg, coerced, rawConfigs);
    return;
  }

  // Write to raw (un-merged) config so project overrides don't leak
  setByPath(rawConfigs[pkg], settingPath, coerced, pkg);

  const configPath = packageConfigPath(dir, pkg);
  await saveJSON(configPath, rawConfigs[pkg]);

  console.log(`${keyArg} = ${formatValue(coerced)}`);

  // The project config's `<pkg>` section is merged over the package file, so a
  // value it holds for this key still wins (the dashboard saves rex settings
  // there). Say so, or the set looks like it did nothing.
  const projectSection = (await loadProjectConfig(dir))?.[pkg];
  const shadow = projectSection && typeof projectSection === "object" ? getByPath(projectSection, settingPath, pkg) : undefined;
  if (shadow !== undefined && JSON.stringify(shadow) !== JSON.stringify(coerced)) {
    console.error(
      `Note: the project config (${projectConfigLabel(dir, PROJECT_CONFIG_FILE)} or its machine-local overlay) sets ${keyArg} = ${formatValue(shadow)}, and it wins over the ${pkg} config file. Remove it there for this value to apply.`,
    );
  }
}

/**
 * Write a package setting listed in {@link LOCAL_ONLY_SETTINGS} to the
 * `<pkg>` section of `.n-dx.local.json`. The package file keeps its neutral
 * value and a shared `.n-dx.json` copy is removed: either would otherwise
 * stay the repository's credential routing and keep the checkout untrusted.
 */
async function setPackageSettingLocally(dir, pkg, settingPath, keyArg, coerced, rawConfigs) {
  // Only the settings PACKAGE_LOCAL_ONLY_VALUES lists come here. Requiring both
  // keys to be its own properties keeps `local[pkg]`, `rawConfigs[pkg]` and the
  // delete below off Object.prototype, as splitSettingPath does for paths.
  if (!Object.hasOwn(PACKAGE_LOCAL_ONLY_VALUES, pkg) || !Object.hasOwn(PACKAGE_LOCAL_ONLY_VALUES[pkg], settingPath)) {
    throw new Error(`"${keyArg}" is not a machine-local package setting.`);
  }
  const localPath = projectConfigPath(dir, LOCAL_CONFIG_FILE);
  const local = await loadProjectConfigFile(dir, LOCAL_CONFIG_FILE);
  if (!local[pkg] || typeof local[pkg] !== "object") local[pkg] = {};
  setByPath(local[pkg], settingPath, coerced, pkg);
  await saveProjectJSON(localPath, local);
  console.log(`${keyArg} = ${formatValue(coerced)}  (in ${projectConfigLabel(dir, LOCAL_CONFIG_FILE)})`);

  const neutral = PACKAGE_LOCAL_ONLY_VALUES[pkg][settingPath];
  const current = getByPath(rawConfigs[pkg], settingPath, pkg);
  if (current !== undefined && current !== neutral) {
    // Local-only package settings are top-level keys, so delete needs no path walk.
    if (neutral === undefined) delete rawConfigs[pkg][settingPath];
    else setByPath(rawConfigs[pkg], settingPath, neutral, pkg);
    await saveJSON(packageConfigPath(dir, pkg), rawConfigs[pkg]);
  }

  printMovedToLocalConfig(dir, await removeFromSharedConfig(dir, [[pkg, settingPath]]));
}

// ── GET mode handler ─────────────────────────────────────────────────────────

/** Handle GET mode: retrieve and display a single key or whole section. */
async function handleGet(keyArg, configs, flags) {
  // Special handling for top-level language key
  if (keyArg === "language") {
    const value = configs.language || "auto";
    if (flags.json) {
      console.log(JSON.stringify(value));
    } else {
      console.log(value);
    }
    return;
  }

  const dotIdx = keyArg.indexOf(".");
  if (dotIdx === -1) {
    // Show whole package/section config
    const pkg = keyArg;
    // `claude` resolves `llm.claude.*` over the legacy block per field — a
    // project configured entirely under the modern key must not report "no
    // configuration set" just because the legacy section was never written.
    const sectionConfig = pkg === "claude" ? await resolveClaudeSettings(configs) : configs[pkg];
    if (!sectionConfig) {
      if (PROJECT_SECTIONS.has(pkg)) {
        console.error(
          `No ${pkg} configuration set. Use 'n-dx config ${pkg}.<key> <value>' to add settings.`,
        );
      } else {
        console.error(`Package "${pkg}" is not initialized or has no config.`);
      }
      process.exit(1);
    }

    if (flags.json) {
      console.log(JSON.stringify(sectionConfig, null, 2));
    } else {
      printSection(pkg, sectionConfig);
      console.log();
    }
    return;
  }

  const pkg = keyArg.slice(0, dotIdx);
  const settingPath = keyArg.slice(dotIdx + 1);
  const sectionConfig = pkg === "claude" ? await resolveClaudeSettings(configs) : configs[pkg];

  const value = sectionConfig ? getByPath(sectionConfig, settingPath, pkg) : undefined;
  if (value === undefined) {
    const defaultValue = getProjectKeyDefault(pkg, settingPath);
    if (defaultValue !== null) {
      printKeyDefault(defaultValue, flags);
      return;
    }
    if (!sectionConfig && !PROJECT_SECTIONS.has(pkg)) {
      console.error(`Package "${pkg}" is not initialized or has no config.`);
    } else {
      console.error(`Key "${keyArg}" not found.`);
    }
    process.exit(1);
  }

  if (flags.json) {
    console.log(JSON.stringify(value, null, 2));
  } else {
    console.log(formatValue(value));
  }
}

/**
 * Return the known default value for a project-section key, or null if unknown.
 * Used to show helpful defaults when a key hasn't been set yet.
 */
function getProjectKeyDefault(pkg, settingPath) {
  if (pkg === "cli" && settingPath in CLI_TIMEOUT_DEFAULTS) {
    return CLI_TIMEOUT_DEFAULTS[settingPath];
  }
  if (pkg === "rex" && settingPath === "generateShortTitles") return true;
  if (pkg === "rex" && settingPath === "attribution") return DEFAULT_REX_ATTRIBUTION;
  return null;
}

/**
 * Print a default value for an unset key, noting that it's the default.
 */
function printKeyDefault(defaultValue, flags) {
  if (flags.json) {
    console.log(JSON.stringify(defaultValue));
  } else {
    console.log(`${formatValue(defaultValue)}  (default, not set in config)`);
  }
}

// ── SHOW mode handler ────────────────────────────────────────────────────────

/** Handle SHOW mode: display all configs. */
async function handleShowAll(configs, flags) {
  // Resolve `llm.claude.*` over the legacy block per field so a project
  // configured entirely under the modern key still shows a `claude` section,
  // and one with legacy fields beside a partial modern block shows the merge
  // rather than whichever location happened to load into `configs.claude`.
  const claude = await resolveClaudeSettings(configs);
  const displayConfigs = { ...configs };
  if (claude !== undefined) {
    displayConfigs.claude = claude;
  } else {
    delete displayConfigs.claude;
  }

  if (flags.json) {
    console.log(JSON.stringify(displayConfigs, null, 2));
    return;
  }

  console.log("n-dx configuration:");
  for (const [pkg, config] of Object.entries(displayConfigs)) {
    if (config._error) {
      console.log(`\n  ${pkg} (error: ${config._error})`);
    } else if (typeof config === "string") {
      // Scalar top-level keys (e.g. language)
      console.log(`\n  ${pkg}  ${config}`);
    } else {
      printSection(pkg, config);
    }
  }
  console.log();
}

// ── Extension config sections ────────────────────────────────────────────────

/**
 * Each extension owns `extensions.<name>` in the user config
 * (`<ndx home>/config.json`) and in the project config, merged project over
 * user, and checked against the manifest's `configSchema` when it names one
 * (docs/architecture/extensions.md, "Config"). The check itself lives in
 * extension-config-schema.js and reaches this file as an injected callback
 * ({@link ConfigCommandDeps}). The user config's
 * `extensions.paths` is discovery's, which is why `paths` is a reserved
 * extension name.
 */
export const EXTENSIONS_SECTION = "extensions";

/** The user config in the n-dx home. */
const USER_CONFIG_FILE = "config.json";

function userConfigPath(home) {
  return join(home, USER_CONFIG_FILE);
}

async function loadUserConfig(home) {
  return loadOptionalJSON(userConfigPath(home));
}

/**
 * The user config for a write: `{}` when there is none, and an error naming
 * the file when it is not a JSON object. Users hand-edit it for
 * `extensions.paths`, so writing over a typo would lose their settings.
 */
async function loadUserConfigForWrite(home) {
  const path = userConfigPath(home);
  if (!(await fileExists(path))) return {};
  let config;
  try {
    config = await loadJSON(path);
  } catch (err) {
    throw new Error(`Cannot update ${path}: it is not valid JSON (${err.message}). Fix or remove it, then try again.`);
  }
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    throw new Error(`Cannot update ${path}: it does not hold a JSON object. Fix or remove it, then try again.`);
  }
  return config;
}

/** Write the user config through a temporary file and a rename. */
async function saveUserConfig(home, config) {
  const path = userConfigPath(home);
  const tmp = `${path}.${process.pid}.tmp`;
  await mkdir(home, { recursive: true });
  await saveJSON(tmp, config);
  await rename(tmp, path);
}

/** `value` when it is a plain object, else `{}`. */
function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** `config.extensions[name]`, or `{}`. */
function extensionSection(config, name) {
  const sections = plainObject(config[EXTENSIONS_SECTION]);
  return Object.hasOwn(sections, name) ? plainObject(sections[name]) : {};
}

/**
 * Coerce a typed value the way {@link coerceValue} does, except that a type
 * the schema declares wins over the guess: a `string` setting stays a string
 * however numeric it looks.
 */
function coerceExtensionValue(newValue, existingValue, schemaType, itemType) {
  const types = Array.isArray(schemaType) ? schemaType : [schemaType];
  if (types.includes("string")) return newValue;
  if (types.includes("null") && newValue === "null") return null;
  switch (types.find((type) => type !== "null")) {
    case "string": return newValue;
    case "number":
    case "integer": return coerceValue(newValue, 0);
    case "boolean": return coerceValue(newValue, false);
    case "array": return coerceValue(newValue, []).map((value) => coerceExtensionValue(value, undefined, itemType));
    default: return coerceValue(newValue, existingValue);
  }
}

/**
 * One extension's config section: the user's `extensions.<name>` with the
 * project's over it. What `NDX_EXTENSION_CONFIG` holds once the caller has
 * checked it against the extension's `configSchema`. Without `dir` (a
 * sidecar, which serves no single project) it is the user's section alone.
 *
 * @param {object} options
 * @param {string} [options.dir]  The project.
 * @param {string} options.home  The n-dx home.
 * @param {string} options.name  The extension's manifest `name`.
 * @returns {Promise<Record<string, unknown>>}
 */
export async function loadExtensionConfig({ dir, home, name }) {
  const project = dir === undefined ? {} : extensionSection(await loadEffectiveProjectConfig(dir), name);
  return deepMerge(extensionSection(await loadUserConfig(home), name), project);
}

/**
 * SET mode for `extensions.<name>.<key>`: writes the project config, or the
 * user config with `--user`, after checking the merged result against the
 * extension's `configSchema`. A missing `required` key is not an error here,
 * since a section is filled one key at a time; the run refuses it instead.
 */
async function handleSetExtensionConfig(dir, settingPath, keyArg, valueArg, flags, deps) {
  const fail = (message) => {
    console.error(message);
    process.exit(1);
  };
  const force = flags.force === "true";
  const dotIdx = settingPath.indexOf(".");
  const name = dotIdx === -1 ? "" : settingPath.slice(0, dotIdx);
  const keyPath = dotIdx === -1 ? "" : settingPath.slice(dotIdx + 1);
  if (!name || !keyPath) {
    fail(`Invalid key "${keyArg}". Use ${EXTENSIONS_SECTION}.<name>.<key>`);
    return;
  }
  let keyParts;
  try {
    splitSettingPath(name);
    keyParts = splitSettingPath(keyPath);
  } catch (err) {
    fail(err.message);
    return;
  }

  if (!deps.extensionConfigChecker) {
    throw new TypeError("runConfig: deps.extensionConfigChecker is required to set an extensions.<name> key");
  }
  const home = resolveNdxHome();
  const found = deps.extensionConfigChecker(name, dir, home);
  if ("refused" in found) {
    fail(found.refused);
    return;
  }
  if ("error" in found && !force) {
    fail(`${found.error}\n  Use --force to set this value anyway.`);
    return;
  }
  const checker = "checker" in found ? found.checker : undefined;

  let user;
  try {
    user = flags.user === "true" ? await loadUserConfigForWrite(home) : await loadUserConfig(home);
  } catch (err) {
    fail(err.message);
    return;
  }
  const shared = await loadProjectConfigFile(dir, PROJECT_CONFIG_FILE);
  const local = await loadLocalConfig(dir);
  const merged = () => deepMerge(extensionSection(user, name), extensionSection(deepMerge(shared, local), name));

  const existing = getByPath(merged(), keyPath);
  if (existing !== null && typeof existing === "object" && !Array.isArray(existing)) {
    fail(`Cannot set "${keyArg}" — it's an object. Set individual keys instead.`);
    return;
  }
  let coerced;
  try {
    coerced = coerceExtensionValue(valueArg, existing, checker?.typeAt(keyParts), checker?.typeAt([...keyParts, "0"]));
  } catch (err) {
    fail(`Invalid value for "${keyArg}": ${err.message}`);
    return;
  }

  const target = flags.user === "true" ? user : shared;
  target[EXTENSIONS_SECTION] = plainObject(target[EXTENSIONS_SECTION]);
  const section = extensionSection(target, name);
  target[EXTENSIONS_SECTION][name] = section;
  setByPath(section, keyPath, coerced);

  if (checker && !force) {
    const errors = checker.check(merged()).filter((e) => e.keyword !== "required");
    if (errors.length > 0) {
      fail([
        `Invalid value for "${keyArg}": ${EXTENSIONS_SECTION}.${name} would not match its configSchema:`,
        ...errors.map((e) => `  ${e.message}`),
        "  Use --force to set this value anyway.",
      ].join("\n"));
      return;
    }
  }

  if (target === user) {
    await saveUserConfig(home, user);
  } else {
    await saveProjectJSON(projectConfigPath(dir, PROJECT_CONFIG_FILE), shared);
  }
  console.log(`${keyArg} = ${formatValue(coerced)}`);
  if (JSON.stringify(getByPath(merged(), keyPath)) !== JSON.stringify(coerced)) {
    const winner = target === user ? "the project config" : projectConfigLabel(dir, LOCAL_CONFIG_FILE);
    console.error(`Note: ${winner} also sets "${keyArg}", and its value wins.`);
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────

/**
 * Finds the installed extension `name` for the project `dir` and returns the
 * checker for its `configSchema`, or why there is none. cli.js passes
 * `configCheckerByName` (extension-config-schema.js): config.js imports
 * nothing beyond node builtins and its same-package helpers (win-spawn.js,
 * layout.js, file-permissions.js, gitignore.js).
 *
 * @callback ExtensionConfigCheckerLookup
 * @param {string} name
 * @param {string} dir
 * @param {string} home
 * @returns {{checker: import("./extension-config-schema.js").ExtensionConfigChecker} | {error: string} | {refused: string}}
 *   `refused` (a reserved name) holds even with `--force`.
 */

/**
 * What `cli.js` hands `ndx config`.
 *
 * @typedef {object} ConfigCommandDeps
 * @property {ExtensionConfigCheckerLookup} [extensionConfigChecker]  Required
 *   to set an `extensions.<name>` key; setting one without it throws.
 */

// ── credentials namespace ────────────────────────────────────────────────────

/**
 * Credential names `ndx config credentials.<name>` accepts: the TypeSafe (Jev)
 * key and the vendor keys. Mirrors llm-client's `CLI_CREDENTIAL_NAMES`, which
 * the spawned CLI checks again.
 */
const CREDENTIAL_NAMES = new Set(["typesafe", "claude", "codex", "google"]);

/**
 * Run llm-client's credential CLI. The store is owned by llm-client; this tier
 * only spawns it, and a value travels on stdin — never argv, so it is in no
 * process list and no spawn log.
 *
 * On success, what the child wrote to stderr — a warning such as a Windows
 * ACL it could not restrict — is forwarded to this process's stderr, since
 * the command still did what was asked. On failure the caller reports
 * `stderr`. The CLI never writes a credential value to either stream.
 *
 * A spawn refused before it starts — on Windows, a path holding a `%NAME%`
 * cmd.exe would expand — is a failure like any other: its message becomes
 * `stderr`, so the caller prints one line rather than a stack.
 *
 * @param {string[]} args
 * @param {string} [input]
 * @param {typeof spawnSyncCli} [spawn]
 * @returns {{ code: number, stdout: string, stderr: string }}
 */
export function spawnCredentialsCli(args, input, spawn = spawnSyncCli) {
  const script = createRequire(import.meta.url).resolve(
    "@n-dx/llm-client/dist/cli/credentials.js",
  );
  let result;
  try {
    result = spawn(process.execPath, [script, ...args], {
      encoding: "utf-8",
      input: input ?? "",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err) {
    return { code: 1, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  }
  const code = typeof result.status === "number" ? result.status : 1;
  const stderr = String(result.stderr || result.error?.message || "");
  if (code === 0 && stderr) process.stderr.write(stderr);
  return { code, stdout: String(result.stdout ?? ""), stderr };
}

/**
 * Characters `--helper` refuses anywhere in the command, quoted or not. No
 * shell ever runs the helper, so they would be passed on literally; refusing
 * them means a command written for a shell (a pipe, a redirect, a
 * substitution) fails here instead of failing obscurely on every run.
 */
const HELPER_REFUSED = [
  ["|", "a pipe"],
  [";", "a command separator"],
  ["&", "a command separator"],
  [">", "a redirect"],
  ["<", "a redirect"],
  ["$(", "a command substitution"],
  ["`", "a command substitution"],
];

/**
 * Split a `--helper` command into argv with shell-style quoting and no
 * expansion: whitespace separates words; single quotes keep everything
 * literally; double quotes keep everything but `\"` and `\\`; outside quotes
 * a backslash keeps the next character. `$VAR`, `~` and globs stay literal.
 * The helper later runs with `execFileSync(argv[0], argv.slice(1))`, no shell.
 *
 * @param {string} text
 * @returns {{ argv: string[] } | { error: string }}
 */
export function parseHelperCommand(text) {
  for (const [token, what] of HELPER_REFUSED) {
    if (text.includes(token)) {
      return { error: `the command contains ${JSON.stringify(token)} (${what}). It runs without a shell, so write a single command; wrap anything more in a script.` };
    }
  }
  if (/[\0\r\n]/.test(text)) return { error: "the command contains a line break." };
  const argv = [];
  let word = null;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else word += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) word += text[++i];
      else word += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (word !== null) argv.push(word);
      word = null;
      continue;
    }
    word ??= "";
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "\\" && i + 1 < text.length) word += text[++i];
    else word += ch;
  }
  if (quote) return { error: `the command has an unterminated ${quote} quote.` };
  if (word !== null) argv.push(word);
  if (argv.length === 0 || argv[0] === "") return { error: "the command is empty." };
  if (argv[0].startsWith("-")) return { error: `the command may not start with "-" (${JSON.stringify(argv[0])}).` };
  return { argv };
}

/** Read one line from a TTY with echo off. Resolves null on Ctrl-C. */
function readHiddenLine(promptText) {
  return new Promise((resolveLine) => {
    const stdin = process.stdin;
    let value = "";
    process.stderr.write(promptText);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf-8");
    const finish = (result) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
      resolveLine(result);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\u0003" || ch === "\u0004") return finish(null);
        if (ch === "\r" || ch === "\n") return finish(value);
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readAllStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf-8");
}

const ARGV_VALUE_WARNING =
  "Warning: a value on the command line lands in your shell history and the process list. " +
  "Prefer the hidden prompt or --stdin.";

/**
 * The vendor a settings key names when it is a vendor API key:
 * `llm.<vendor>.api_key`, or the legacy `claude.api_key` (a legacy write is
 * stored under `llm.`). Null for every other key.
 *
 * @param {string} key
 * @returns {"claude" | "codex" | "google" | null}
 */
function vendorOfApiKey(key) {
  const match = /^(?:llm\.)?(claude|codex|google)\.api_key$/.exec(key);
  return match ? match[1] : null;
}

/** Vendors with a CLI login, so a stored key can change which mode they run in. */
const CLI_VENDORS = new Set(["claude", "codex"]);

/**
 * Make a vendor's stored key take effect in this checkout: when neither
 * config file sets `llm.<vendor>.auth`, write `api` to `.n-dx.local.json` and
 * say so. A store-only key never selects the API (auth `auto`), but writing
 * `llm.<vendor>.api_key` always has, so the alias keeps that effect visible.
 * An explicit auth, `cli` included, is never overwritten. google has no CLI
 * login, so there is no mode to switch. When git tracks the local file, the
 * switch is not written as a side effect: it would reach everyone who checks
 * the repository out, so the user is told to set it.
 */
async function setApiAuthIfUnset(dir, vendor) {
  if (!CLI_VENDORS.has(vendor)) return;
  for (const which of [PROJECT_CONFIG_FILE, LOCAL_CONFIG_FILE]) {
    if ((await loadProjectConfigFile(dir, which)).llm?.[vendor]?.auth !== undefined) return;
  }
  const status = await localConfigTrackedStatus(dir);
  if (status.tracked) {
    console.log(
      `llm.${vendor}.auth is unset and left so: ${projectConfigLabel(dir, LOCAL_CONFIG_FILE)} is not machine-local (${status.reason}). ` +
        `To use the stored key in this checkout: ndx config llm.${vendor}.auth api`,
    );
    return;
  }
  const local = await loadProjectConfigFile(dir, LOCAL_CONFIG_FILE);
  setByPath(local, `llm.${vendor}.auth`, "api", "llm");
  await saveProjectJSON(projectConfigPath(dir, LOCAL_CONFIG_FILE), local, { ownerOnly: true });
  console.log(
    `llm.${vendor}.auth = api (it was unset, so ${vendor} now uses the stored key; set it to cli or auto to change that)`,
  );
}

/**
 * Remove a vendor's `api_key` from one project config file, from both its
 * `llm.<vendor>` and legacy `claude` homes. Returns whether the file changed.
 */
async function removeFileApiKey(dir, which, vendor) {
  const data = await loadProjectConfigFile(dir, which);
  let changed = false;
  for (const holder of [data.llm?.[vendor], vendor === "claude" ? data.claude : undefined]) {
    if (holder && typeof holder === "object" && Object.hasOwn(holder, "api_key")) {
      delete holder.api_key;
      changed = true;
    }
  }
  if (changed) await saveProjectJSON(projectConfigPath(dir, which), data, { ownerOnly: which === LOCAL_CONFIG_FILE });
  return changed;
}

/**
 * Whether git tracks `.n-dx.local.json`, which makes it repository config
 * rather than machine-local. The reader's answer covers what is on disk; a
 * write must also ask git when nothing is: a deleted tracked file or a sparse
 * checkout still has the index entry, and saveJSON's rename would put the
 * path back, ready for `git commit -a`.
 *
 * @param {string} dir
 * @returns {Promise<{ tracked: boolean, reason: string }>}
 */
async function localConfigTrackedStatus(dir) {
  // config.js already uses this foundation reader for trust-aware config I/O.
  const { collectRepoExecutionConfig, isLocalConfigTracked } = await import("@n-dx/llm-client");
  const config = collectRepoExecutionConfig(dir);
  const tracked = config.localConfigTracked || isLocalConfigTracked(dir, { evenIfAbsent: true });
  const unanswered = Boolean(config.localConfigTracked && config.localConfigUnanswered);
  return {
    tracked: Boolean(tracked),
    reason: unanswered ? "git could not confirm it is untracked" : "the file is repository config tracked by git",
  };
}

/**
 * `ndx config llm.<vendor>.api_key <value>`: store the key through the
 * credential CLI, value on stdin. Prints no value. The new key supersedes any
 * copy left in a config file, which would shadow it, so those copies are
 * removed once the store write has succeeded.
 */
async function storeVendorApiKey(dir, vendor, value, keyArg) {
  console.error(ARGV_VALUE_WARNING);
  const result = spawnCredentialsCli(["set", vendor], value);
  if (result.code !== 0) {
    console.error(result.stderr.trim());
    process.exit(1);
  }
  console.log(`${keyArg} stored in the credential store`);
  for (const which of [PROJECT_CONFIG_FILE, LOCAL_CONFIG_FILE]) {
    if (await removeFileApiKey(dir, which, vendor)) {
      console.log(`Removed the older ${keyArg} from ${projectConfigLabel(dir, which)}.`);
    }
  }
  await setApiAuthIfUnset(dir, vendor);
}

/**
 * `ndx config llm.<vendor>.api_key` with no value: source and fingerprint,
 * never the value. A key still in a config file outranks the store, so the
 * file that holds one is named too.
 */
async function showVendorApiKey(dir, vendor, flags) {
  const result = spawnCredentialsCli(["status", ...(flags.json ? ["--json"] : [])]);
  if (result.code !== 0) {
    console.error(result.stderr.trim() || "Could not read the credential store.");
    process.exit(1);
  }
  const shadowedBy = [];
  for (const which of [PROJECT_CONFIG_FILE, LOCAL_CONFIG_FILE]) {
    if ((await fileApiKeys(dir, which)).some((k) => k.vendor === vendor)) shadowedBy.push(which);
  }
  if (flags.json) {
    const { name, source, backend, fingerprint, storeProblem } = JSON.parse(result.stdout).find((s) => s.name === vendor);
    const configFiles = shadowedBy.map((which) => projectConfigLabel(dir, which));
    console.log(JSON.stringify({ name, source, backend, fingerprint, storeProblem, configFiles }));
    return;
  }
  const lines = result.stdout.split("\n");
  console.log(lines.find((l) => l.startsWith(`${vendor}: `)) ?? `${vendor}: not set`);
  // Why the store was not read, with the fix (status reports it, not stderr).
  const notRead = lines.find((l) => l.startsWith("Store not read: "));
  if (notRead) console.log(notRead);
  for (const which of shadowedBy) {
    const move = which === LOCAL_CONFIG_FILE ? "ndx config credentials --import" : `ndx config credentials.${vendor}, then delete llm.${vendor}.api_key from that file`;
    console.log(`${projectConfigLabel(dir, which)} also holds a ${vendor} key, which is used instead. Move it: ${move}`);
  }
}

/** The vendor keys `.n-dx.local.json` holds, as `{ vendor, value }`. */
function localFileApiKeys(dir) {
  return fileApiKeys(dir, LOCAL_CONFIG_FILE);
}

/** The vendor keys one project config file holds, as `{ vendor, value }`. */
async function fileApiKeys(dir, which) {
  const local = await loadProjectConfigFile(dir, which);
  const found = [];
  for (const vendor of ["claude", "codex", "google"]) {
    const candidates = [local.llm?.[vendor]?.api_key, vendor === "claude" ? local.claude?.api_key : undefined];
    const value = candidates.find((v) => typeof v === "string" && v.length > 0);
    if (value) found.push({ vendor, value });
  }
  return found;
}

/**
 * Move `.n-dx.local.json`'s API keys into the credential store. Each key is
 * written to the store first and removed from the file only after that write
 * succeeded, so a failed write loses nothing. A vendor whose store entry is a
 * helper is skipped: the password-manager setup outranks a plaintext file key,
 * and overwriting it would put that key in the store as plaintext. A key the
 * store already holds is only removed from the file. A different stored key
 * is replaced only when `confirm` (a terminal) accepts a question naming both
 * fingerprints; a no skips the vendor, and with no `confirm` the vendor is
 * skipped as a failure, since nobody chose. Never prints a value.
 * Returns whether nothing failed. Exported for tests, which inject `confirm`.
 *
 * @param {string} dir
 * @param {((question: string) => Promise<boolean>) | null} confirm
 */
export async function importLocalApiKeys(dir, confirm) {
  const label = projectConfigLabel(dir, LOCAL_CONFIG_FILE);
  const status = spawnCredentialsCli(["status", "--json"]);
  if (status.code !== 0) {
    console.error(`Could not read the credential store; nothing imported: ${status.stderr.trim()}`);
    return false;
  }
  const statuses = JSON.parse(status.stdout);
  // A store that was not read reports no entries, so the helper and
  // different-key guards below would pass and `set` would replace what it holds.
  const storeProblem = statuses.find((s) => s.storeProblem)?.storeProblem;
  if (storeProblem) {
    console.error(`The credential store was not read; nothing imported. ${storeProblem}`);
    return false;
  }
  const { credentialFingerprint } = await import("@n-dx/llm-client");
  const stored = new Map(statuses.map((s) => [s.name, s]));
  let allMoved = true;
  for (const { vendor, value } of await localFileApiKeys(dir)) {
    const entry = stored.get(vendor);
    if (entry?.backend === "helper") {
      console.log(
        `Skipped the ${vendor} key: the credential store runs a helper for ${vendor}. ` +
          `The key stays in ${label}; remove it there by hand.`,
      );
      continue;
    }
    const fileFingerprint = credentialFingerprint(value);
    if (entry?.backend) {
      // An exported key hides the stored one's fingerprint: never a match.
      const storedFingerprint = entry.source === "file" ? entry.fingerprint : null;
      if (storedFingerprint === fileFingerprint) {
        await removeFileApiKey(dir, LOCAL_CONFIG_FILE, vendor);
        console.log(`The ${vendor} key in ${label} is already in the credential store; removed it from ${label}.`);
        await setApiAuthIfUnset(dir, vendor);
        continue;
      }
      const shown = storedFingerprint ?? "unknown: an exported key hides it";
      const question =
        `The credential store holds a different ${vendor} key (fingerprint ${shown}). ` +
        `Replace it with the one in ${label} (fingerprint ${fileFingerprint})? [y/N] `;
      if (!(confirm && (await confirm(question)))) {
        const skipped =
          `Skipped the ${vendor} key: the credential store holds a different one ` +
          `(stored fingerprint ${shown}, ${label} fingerprint ${fileFingerprint}). ` +
          `The key stays in ${label}, where it outranks the store; run ndx config credentials --import in a terminal to choose, or remove it there by hand.`;
        if (confirm) {
          // The operator answered no: their choice, not a failure.
          console.log(skipped);
        } else {
          // Nobody could choose, so the import did not finish.
          allMoved = false;
          console.error(skipped);
        }
        continue;
      }
    }
    const result = spawnCredentialsCli(["set", vendor], value);
    if (result.code !== 0) {
      allMoved = false;
      console.error(`Could not store the ${vendor} key; it stays in ${label}: ${result.stderr.trim()}`);
      continue;
    }
    await removeFileApiKey(dir, LOCAL_CONFIG_FILE, vendor);
    console.log(`Moved the ${vendor} key from ${label} to the credential store.`);
    await setApiAuthIfUnset(dir, vendor);
  }
  return allMoved;
}

/** One line from stdin, for a yes/no answer. */
async function readAnswer() {
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of rl) return line;
    return "";
  } finally {
    rl.close();
  }
}

/**
 * Ask a yes/no question on stderr; only a y or yes is a yes. Exported for
 * tests, which inject `read` in place of the terminal.
 *
 * @param {string} question
 * @param {() => Promise<string>} [read]
 */
export async function confirmOnTerminal(question, read = readAnswer) {
  process.stderr.write(question);
  return /^y(es)?$/i.test((await read()).trim());
}

/**
 * `ndx config credentials` with a key in `.n-dx.local.json`: `--import` moves
 * it without a prompt, a terminal is asked, and anything else is told how.
 * A tracked (or untellable) local file is repository config: its keys belong
 * to the repository, so they are never moved into this user's store and the
 * shared file is never rewritten.
 */
async function offerKeyImport(dir, flags) {
  const keys = await localFileApiKeys(dir);
  if (keys.length === 0) return;
  const label = projectConfigLabel(dir, LOCAL_CONFIG_FILE);
  const names = keys.map((k) => k.vendor).join(", ");
  const tracked = await localConfigTrackedStatus(dir);
  if (tracked.tracked) {
    console.log(
      `${label} holds an API key (${names}), but the file belongs to the repository (${tracked.reason}), ` +
        `so its keys are not moved to your credential store. Each one is used instead of the credential store's ` +
        `until it is removed from ${label}. Store your own with: ndx config credentials.<vendor>`,
    );
    return;
  }
  const terminal = Boolean(process.stdin.isTTY && process.stderr.isTTY);
  if (flags.import !== "true") {
    if (!terminal) {
      console.log(`${label} holds an API key (${names}). Move it to the credential store: ndx config credentials --import`);
      return;
    }
    if (!(await confirmOnTerminal(`${label} holds an API key (${names}). Move it to the credential store? [y/N] `))) return;
  }
  // Moving a key rewrites n-dx's own config files: wait for a run that holds
  // them, and record the rewrite as n-dx's, so the next `ndx work` does not
  // refuse to start on it.
  await waitForConfigRun(dir);
  const own = await beginOwnConfigWrite(dir, [
    projectConfigPath(dir, PROJECT_CONFIG_FILE),
    projectConfigPath(dir, LOCAL_CONFIG_FILE),
  ]);
  let moved;
  try {
    moved = await importLocalApiKeys(dir, terminal ? confirmOnTerminal : null);
  } finally {
    own.finish();
  }
  if (!moved) process.exit(1);
}

/**
 * `ndx config credentials[.<name>]`: the per-user credential store.
 * Never prints a value. The store is per-user, not per-project; the directory
 * argument (default: the current one) only chooses whose `llm.<vendor>.auth`
 * the status reports.
 */
async function handleCredentials(positional, flags) {
  const keyArg = positional[0];
  const fail = (message) => {
    console.error(message);
    process.exit(1);
  };
  const usageFail = (message) => {
    console.error(message);
    process.exit(2);
  };

  if (keyArg === "credentials") {
    const project = resolve(positional[1] ?? ".");
    const check = flags.check === "true" ? ["--check"] : [];
    await offerKeyImport(project, flags);
    const result = spawnCredentialsCli(["status", `--project=${project}`, ...check]);
    if (result.code !== 0) return fail(result.stderr.trim() || "Could not read the credential store.");
    console.log("Credentials (per-user: shared by every project)");
    console.log(result.stdout.trimEnd());
    console.log(`Set one with: ndx config credentials.<${[...CREDENTIAL_NAMES].join("|")}>`);
    return;
  }

  const name = keyArg.slice("credentials.".length);
  if (!CREDENTIAL_NAMES.has(name)) {
    return fail(
      `Unknown credential "${name}". Known: ${[...CREDENTIAL_NAMES].map((n) => `credentials.${n}`).join(", ")}.`,
    );
  }

  if (flags.test === "true") {
    if (name !== "typesafe") return usageFail(`--test checks the TypeSafe key only: ndx config credentials.typesafe --test`);
    const result = spawnCredentialsCli(["test", name]);
    // The spawned CLI reports ok on stdout and every failure on stderr.
    const text = (result.stdout || result.stderr).trim();
    if (result.code !== 0) return fail(text);
    console.log(text);
    return;
  }

  if (flags.unset === "true") {
    const result = spawnCredentialsCli(["unset", name]);
    if (result.code !== 0) return fail(result.stderr.trim());
    console.log(result.stdout.trimEnd());
    return;
  }

  // `ndx config <key> [dir]`: a trailing existing directory is the ignored
  // directory argument, never the value — `credentials.typesafe .` must not
  // store "." over a good key.
  const valueArgs = positional.slice(1);
  if (valueArgs.length > 0) {
    const last = await stat(resolve(valueArgs[valueArgs.length - 1])).catch(() => null);
    if (last?.isDirectory()) valueArgs.pop();
  }

  if (flags.helper !== undefined) {
    // `--helper "<cmd>"` arrives as a bare flag and the next positional;
    // `--helper=<cmd>` as the flag's value.
    const text = flags.helper === "true" ? valueArgs[0] : flags.helper;
    if (!text) return usageFail(`--helper needs a command, e.g. ndx config credentials.${name} --helper "op read op://vault/item/field"`);
    const parsed = parseHelperCommand(text);
    if ("error" in parsed) return usageFail(`Refusing --helper: ${parsed.error}`);
    const result = spawnCredentialsCli(["set-helper", name], JSON.stringify(parsed.argv));
    if (result.code !== 0) return result.code === 2 ? usageFail(result.stderr.trim()) : fail(result.stderr.trim());
    console.log(result.stdout.trimEnd());
    return;
  }

  let value;
  if (flags.stdin === "true") {
    value = await readAllStdin();
  } else if (valueArgs.length > 0) {
    console.error(ARGV_VALUE_WARNING);
    value = valueArgs[0];
  } else if (process.stdin.isTTY && process.stderr.isTTY) {
    value = await readHiddenLine(`${name} key (input hidden): `);
    if (value === null) return fail("Cancelled; nothing stored.");
  } else {
    return fail(
      `No value given. Run on a terminal for a hidden prompt, or pipe it: printf %s "$KEY" | ndx config credentials.${name} --stdin`,
    );
  }

  const result = spawnCredentialsCli(["set", name], value);
  if (result.code !== 0) return fail(result.stderr.trim());
  console.log(result.stdout.trimEnd());
}

/**
 * @param {string[]} args
 * @param {ConfigCommandDeps} [deps]
 */
/** SET mode: write one key, routed to the file or store that owns it. */
async function handleSet(dir, keyArg, valueArg, configs, rawConfigs, flags, deps) {
  // Special handling for top-level language key (no dot notation needed)
  if (keyArg === "language") {
    if (!VALID_LANGUAGES.has(valueArg)) {
      console.error(
        `Invalid language "${valueArg}". Valid values: ${[...VALID_LANGUAGES].join(", ")}`,
      );
      process.exit(1);
    }
    const configPath = projectConfigPath(dir, PROJECT_CONFIG_FILE);
    const current = await loadProjectConfigFile(dir, PROJECT_CONFIG_FILE);
    current.language = valueArg;
    await saveProjectJSON(configPath, current);
    console.log(`language = ${valueArg}`);
    return;
  }

  const dotIdx = keyArg.indexOf(".");
  if (dotIdx === -1) {
    console.error(
      `Invalid key "${keyArg}". Use dot notation: <package>.<setting>`,
    );
    process.exit(1);
  }

  const pkg = keyArg.slice(0, dotIdx);
  const settingPath = keyArg.slice(dotIdx + 1);

  if (pkg === EXTENSIONS_SECTION) {
    await handleSetExtensionConfig(dir, settingPath, keyArg, valueArg, flags, deps);
  } else if (PROJECT_SECTIONS.has(pkg)) {
    await handleSetProjectSection(
      dir,
      pkg,
      settingPath,
      keyArg,
      valueArg,
      configs,
      flags,
    );
  } else {
    await handleSetPackageConfig(
      dir,
      pkg,
      settingPath,
      keyArg,
      valueArg,
      configs,
      rawConfigs,
      flags,
    );
  }
}

export async function runConfig(args, deps = {}) {
  const { flags, positional } = parseArgs(args);

  if (flags.help) {
    console.log(HELP_TEXT);
    return;
  }

  // User-scoped: needs no project, and a directory argument means nothing.
  if (positional[0] === "credentials" || positional[0]?.startsWith("credentials.")) {
    await handleCredentials(positional, flags);
    return;
  }

  const { dir, keyArg, valueArg } = await resolvePositionalArgs(positional);
  // A save while a run holds the config waits for the run, and is read and
  // merged against the files as the run leaves them.
  if (keyArg && valueArg !== undefined) await waitForConfigRun(dir);
  const { configs, rawConfigs } = await loadAllConfigs(dir);

  // Every config invocation checks the shared file for keys that predate
  // local-only routing. stderr, so `--json` output stays parseable.
  for (const line of formatSharedSecretsWarning(await findSharedSecrets(dir), dir)) {
    console.error(line);
  }

  const keyTargetsProjectSection = (() => {
    if (!keyArg) return false;
    if (keyArg === "language") return true;
    const dotIdx = keyArg.indexOf(".");
    if (dotIdx === -1) return PROJECT_SECTIONS.has(keyArg);
    return PROJECT_SECTIONS.has(keyArg.slice(0, dotIdx));
  })();

  if (Object.keys(configs).length === 0 && !keyTargetsProjectSection) {
    console.error("No n-dx configuration found. Run 'n-dx init' first.");
    process.exit(1);
  }

  // Test connection mode
  if (flags["test-connection"] === "true") {
    await handleTestConnection(dir);
    return;
  }

  // SET mode: key + value
  if (keyArg && valueArg !== undefined) {
    // n-dx's own write, made once no run holds the config and under the lock a
    // starting run takes, so the next run neither reverts it nor takes it for
    // a write that landed after the last run ended. Read again there: a run
    // that started after the wait above has ended, and its files are the ones
    // the save merges into.
    await writeOwnConfigWhenFree(dir, [
      projectConfigPath(dir, PROJECT_CONFIG_FILE),
      projectConfigPath(dir, LOCAL_CONFIG_FILE),
    ], async () => {
      const fresh = await loadAllConfigs(dir);
      await handleSet(dir, keyArg, valueArg, fresh.configs, fresh.rawConfigs, flags, deps);
    });
    return;
  }

  // GET mode: a vendor key is in the credential store, and its value is never shown.
  if (keyArg && vendorOfApiKey(keyArg)) {
    await showVendorApiKey(dir, vendorOfApiKey(keyArg), flags);
    return;
  }

  // GET mode: single key
  if (keyArg) {
    await handleGet(keyArg, configs, flags);
    return;
  }

  // SHOW mode: all configs
  await handleShowAll(configs, flags);
}

/**
 * `ndx auth` — verify the active vendor's credentials on demand.
 *
 * Re-runs the same provider auth preflight used by `ndx init` /
 * `ndx config llm.vendor` so users have a clear, repeatable way to confirm
 * credentials after fixing them (the canonical auth-failure guidance ends
 * with "Verify credentials: ndx auth" pointing here). Works without an
 * initialized project — with no config the default vendor (claude) is
 * checked.
 *
 * On success prints the active vendor, resolved model, and "credentials
 * valid". On failure prints the same structured, JSON-free failure guidance
 * as the config preflight path.
 *
 * @returns {Promise<number>} Exit code: 0 = credentials valid, 1 = failure.
 */
export async function runAuthCheck(args) {
  const { positional } = parseArgs(args);

  // The only meaningful positional is an optional project directory.
  const dir =
    positional[0] && (await fileExists(resolve(positional[0])))
      ? resolve(positional[0])
      : process.cwd();
  const { configs } = await loadAllConfigs(dir);

  const llmConfig =
    configs.llm && typeof configs.llm === "object" ? configs.llm : {};
  const vendor =
    typeof llmConfig.vendor === "string" && llmConfig.vendor
      ? llmConfig.vendor
      : LLM_VENDOR.CLAUDE;

  const { resolveVendorModel } = await import("@n-dx/llm-client");
  const { green, dim } = await import("./cli-brand.js");
  let model;
  try {
    model = resolveVendorModel(vendor, llmConfig);
  } catch {
    model = "unknown";
  }

  console.log(dim(`Checking ${vendor} credentials…`));
  const preflight = await runVendorAuthPreflight(dir, vendor, llmConfig);
  if (preflight.ok) {
    console.log(green(`✓ Credentials valid — vendor: ${vendor}, model: ${model}`));
    return 0;
  }

  await printVendorPreflightFailure(vendor, preflight, llmConfig);
  console.error("Re-run 'ndx auth' after fixing the issue above to verify.");
  return 1;
}
