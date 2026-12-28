/**
 * A stand-in CLI for tests/e2e/hermetic-harness.test.js: prints, as JSON, the
 * home-derived paths it sees and where each name in argv resolves on its
 * PATH. With PROBE_FETCH set it fetches that URL first and reports the result;
 * with PROBE_GIT set it reports the global config file the git it starts reads;
 * with PROBE_HTTP set it makes a node:http request through a stub lookup.
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { request } from "node:http";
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

if (process.env.PROBE_HTTP) {
  // A node:http request, with a stub lookup in place of DNS that resolves
  // every host to PROBE_HTTP_RESOLVE (default 127.0.0.1) and records the names
  // it was asked for. An empty `lookups` means the request stopped before DNS.
  const lookups = [];
  const resolveTo = process.env.PROBE_HTTP_RESOLVE ?? "127.0.0.1";
  const lookup = (hostname, options, callback) => {
    lookups.push(hostname);
    if (options?.all) callback(null, [{ address: resolveTo, family: 4 }]);
    else callback(null, resolveTo, 4);
  };
  report.http = await new Promise((resolve) => {
    const req = request(process.env.PROBE_HTTP, { lookup }, (res) => {
      let body = "";
      res.setEncoding("utf-8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", (err) => resolve({ error: err.message, code: err.code ?? null }));
    req.end();
  });
  report.http.lookups = lookups;
}

process.stdout.write(JSON.stringify(report));
