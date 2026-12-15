/**
 * A stand-in CLI for tests/e2e/hermetic-harness.test.js: prints, as JSON, the
 * home-derived paths it sees and where each name in argv resolves on its
 * PATH. With PROBE_FETCH set it fetches that URL first and reports the result;
 * with PROBE_GIT set it reports the global config file the git it starts reads.
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const isWin = process.platform === "win32";
const pathValue = Object.entries(process.env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "";
const exts = isWin ? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)] : [""];

function which(name) {
  for (const dir of pathValue.split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      if (statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
  return null;
}

const report = {
  homedir: homedir(),
  tmpdir: tmpdir(),
  env: Object.fromEntries(
    ["HOME", "XDG_CONFIG_HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "CLAUDE_CONFIG_DIR", "CODEX_HOME"].map((k) => [k, process.env[k] ?? null]),
  ),
  which: Object.fromEntries(process.argv.slice(2).map((name) => [name, which(name)])),
};

if (process.env.PROBE_GIT) {
  // Where the git this CLI starts reads its global config from.
  report.env.GIT_CONFIG_GLOBAL = process.env.GIT_CONFIG_GLOBAL ?? null;
  // --null: git quotes and escapes an origin path holding a backslash (every
  // Windows path) unless each field is NUL-terminated instead.
  const [origin, value] = execFileSync("git", ["config", "--global", "--show-origin", "--null", "--get", "user.email"], {
    encoding: "utf-8",
    windowsHide: true,
  }).split("\0");
  report.gitGlobalOrigin = { origin, value };
}

if (process.env.PROBE_FETCH) {
  try {
    const res = await fetch(process.env.PROBE_FETCH);
    report.fetch = { status: res.status, body: await res.text() };
  } catch (err) {
    report.fetch = { error: err.message };
  }
}

process.stdout.write(JSON.stringify(report));
