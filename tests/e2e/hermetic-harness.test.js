/**
 * The hermetic harness (tests/hermetic-harness.mjs) as a spawned CLI sees it:
 * the PATH allow-list hides a decoy earlier on the ambient PATH, the home is a
 * temp directory, and a fetch the test did not opt in to fails the test with
 * the URL. The probe CLI (tests/fixtures/hermetic/report-env.mjs) is spawned
 * through the same helper the `run*` helpers use.
 */
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runScript } from "./e2e-helpers.js";
import {
  FETCH_RECORDER_URL,
  claudeConfigDir,
  harnessHome,
  hermeticEnv,
  hermeticPathEntries,
  takeFetchedUrls,
  workerCodexHome,
} from "../hermetic-harness.mjs";

const ROOT = join(import.meta.dirname, "../..");
const PROBE = join(ROOT, "tests/fixtures/hermetic/report-env.mjs");
const isWin = process.platform === "win32";

/** The probe's report, spawned through the e2e helpers' harness env. */
function probe(names = [], opts = {}) {
  return JSON.parse(runScript(PROBE, names, opts));
}

/**
 * The probe's report, spawned asynchronously with `env` so a loopback server
 * in this process can answer it (a sync spawn would block its event loop).
 */
function probeAsync(env) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [PROBE], { env, encoding: "utf-8", windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(JSON.parse(stdout)),
    );
  });
}

/** Run `fn(port)` against a loopback HTTP server answering with `handler`. */
async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await fn(server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/** A fake `name` in `dir` that exits 97 if anything runs it. */
function writeDecoy(dir, name) {
  if (isWin) {
    writeFileSync(join(dir, `${name}.cmd`), "@echo decoy %~n0 ran 1>&2\r\n@exit /b 97\r\n");
  } else {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\necho "decoy ${name} ran" >&2\nexit 97\n`);
    chmodSync(path, 0o755);
  }
}

/** Whether `path` lies inside `dir` (case-insensitive on Windows). */
function isInside(path, dir) {
  const norm = (p) => (isWin ? p.toLowerCase() : p);
  return norm(path).startsWith(norm(dir.endsWith(sep) ? dir : dir + sep));
}

describe("PATH allow-list", () => {
  let decoyDir;
  let ownDir;
  let savedPath;

  beforeAll(() => {
    decoyDir = mkdtempSync(join(tmpdir(), "ndx-harness-decoy-"));
    ownDir = mkdtempSync(join(tmpdir(), "ndx-harness-own-"));
    for (const name of ["rex", "ndx"]) writeDecoy(decoyDir, name);
    writeDecoy(ownDir, "rex");
    // The decoy directory goes first on the worker's own (ambient) PATH, as a
    // global install of another n-dx would be.
    savedPath = process.env.PATH;
    process.env.PATH = `${decoyDir}${delimiter}${savedPath}`;
  });

  afterAll(() => {
    process.env.PATH = savedPath;
    rmSync(decoyDir, { recursive: true, force: true });
    rmSync(ownDir, { recursive: true, force: true });
  });

  it("does not let a spawned CLI find a decoy earlier on the ambient PATH", () => {
    const report = probe(["rex", "ndx"]);
    for (const name of ["rex", "ndx"]) {
      const found = report.which[name];
      expect(found === null || !isInside(found, decoyDir), `${name} resolved to ${found}`).toBe(true);
    }
  });

  it("still finds node, git and sh", () => {
    const report = probe(["node", "git", "sh"]);
    expect(report.which.node).not.toBeNull();
    expect(report.which.git).not.toBeNull();
    expect(report.which.sh).not.toBeNull();
  });

  it("keeps a bin directory the test adds in front of the allow-list", () => {
    const report = probe(["rex"], { env: { ...process.env, PATH: `${ownDir}${delimiter}${process.env.PATH}` } });
    expect(isInside(report.which.rex, ownDir), `rex resolved to ${report.which.rex}`).toBe(true);
  });

  it("drops the ambient remainder of a PATH the test extended", () => {
    const env = hermeticEnv({ ...process.env, PATH: `${ownDir}${delimiter}${process.env.PATH}` });
    const entries = env.PATH.split(delimiter);
    expect(entries[0]).toBe(ownDir);
    expect(entries).not.toContain(decoyDir);
    expect(entries.slice(1)).toEqual(hermeticPathEntries());
  });

  it("adds only the directory of a tool the test names", () => {
    const entries = hermeticEnv(process.env, { tools: ["npm"] }).PATH.split(delimiter);
    expect(entries.slice(0, -1)).toEqual(hermeticPathEntries());
    expect(probe(["npm"], { harness: { tools: ["npm"] } }).which.npm).not.toBeNull();
    expect(() => hermeticEnv(process.env, { tools: ["ndx-no-such-tool"] })).toThrow(/ndx-no-such-tool/);
  });

  it("keeps a PATH that leaves ambient entries out, and the whole ambient PATH on opt-in", () => {
    const minimal = hermeticEnv({ ...process.env, PATH: ownDir });
    expect(minimal.PATH).toBe(ownDir);
    const ambient = hermeticEnv(process.env, { ambientPath: true });
    expect(ambient.PATH).toBe(process.env.PATH);
  });

  it.runIf(isWin)("leaves one PATH variable whatever letter case the test used", () => {
    const env = hermeticEnv({ ...process.env, Path: `${ownDir}${delimiter}${process.env.PATH}` });
    expect(Object.keys(env).filter((key) => key.toUpperCase() === "PATH")).toEqual(["PATH"]);
    expect(env.PATH.split(delimiter)[0]).toBe(ownDir);
  });
});

describe("temp home", () => {
  it("is what a spawned CLI reports for its home-derived paths", () => {
    const { home, tmp } = harnessHome();
    const report = probe();
    expect(report.homedir).toBe(home);
    expect(report.tmpdir).toBe(tmp);
    expect(report.homedir).not.toBe(homedir());
    expect(isInside(report.homedir, realpathSync(tmpdir()))).toBe(true);
    expect(isInside(report.env.XDG_CONFIG_HOME, home)).toBe(true);
    expect(report.env.CLAUDE_CONFIG_DIR).toBe(claudeConfigDir());
    if (isWin) {
      expect(report.env.USERPROFILE).toBe(home);
      expect(isInside(report.env.APPDATA, home)).toBe(true);
      expect(isInside(report.env.LOCALAPPDATA, home)).toBe(true);
    }
  });

  it("is realpath'd, so it matches what the child resolves (macOS /var)", () => {
    const { home } = harnessHome();
    expect(realpathSync(home)).toBe(home);
  });

  it("yields to a home the test sets", () => {
    const own = join(harnessHome().tmp, "own-home");
    const report = probe([], { env: { ...process.env, HOME: own, USERPROFILE: own } });
    expect(report.homedir).toBe(own);
  });
});

describe("Codex home", () => {
  it("is not the worker's: a spawned CLI reads .codex under its own home", () => {
    expect(process.env.CODEX_HOME).toBe(workerCodexHome());
    expect(probe().env.CODEX_HOME).toBeNull();
    const own = join(harnessHome().tmp, "own-home");
    const report = probe([], { env: { ...process.env, HOME: own, USERPROFILE: own } });
    expect(report.env.CODEX_HOME).toBeNull();
    expect(report.homedir).toBe(own);
  });

  it("is kept when the test sets one", () => {
    const own = join(harnessHome().tmp, "own-codex-home");
    expect(probe([], { env: { ...process.env, CODEX_HOME: own } }).env.CODEX_HOME).toBe(own);
  });
});

describe("git config", () => {
  /**
   * The probe reports git's unquoted (`--null`) origin as `file:<path>` beside
   * the value; separators normalised for Windows.
   */
  const slashes = (text) => text.split("\\").join("/");
  const origin = (path) => ({ origin: slashes(`file:${path}`), value: "test@test.com" });
  const reported = ({ gitGlobalOrigin }) => ({ ...gitGlobalOrigin, origin: slashes(gitGlobalOrigin.origin) });

  it("is the worker's for a spawned CLI and the git it starts", () => {
    const report = probe([], { env: { ...process.env, PROBE_GIT: "1" } });
    expect(report.env.GIT_CONFIG_GLOBAL).toBe(process.env.GIT_CONFIG_GLOBAL);
    expect(reported(report)).toEqual(origin(process.env.GIT_CONFIG_GLOBAL));
  });

  it("is added when the test's env leaves GIT_CONFIG_GLOBAL out", () => {
    const report = probe([], { env: { PATH: process.env.PATH, PROBE_GIT: "1" } });
    expect(report.env.GIT_CONFIG_GLOBAL).toBe(process.env.GIT_CONFIG_GLOBAL);
    expect(reported(report)).toEqual(origin(process.env.GIT_CONFIG_GLOBAL));
  });

  it("yields to one the test sets, read back unquoted though its path holds a backslash", () => {
    // A backslash in the name, as every Windows path has one, so each system
    // exercises the path git would quote without --null.
    const own = join(harnessHome().tmp, process.platform === "win32" ? "own-gitconfig" : "own\\gitconfig");
    writeFileSync(own, "[user]\n\temail = test@test.com\n");
    try {
      const report = probe([], { env: { ...process.env, GIT_CONFIG_GLOBAL: own, PROBE_GIT: "1" } });
      expect(own).toContain("\\");
      expect(reported(report)).toEqual(origin(own));
    } finally {
      rmSync(own, { force: true });
    }
  });
});

describe("every suite", () => {
  it("loads the harness through tests/setup-hermetic-env.js", async () => {
    const configs = ["vitest.config.js"];
    for (const dir of readdirSync(join(ROOT, "packages"))) {
      const config = readdirSync(join(ROOT, "packages", dir)).find((f) => /^vitest\.config\.[cm]?[jt]s$/.test(f));
      if (config) configs.push(`packages/${dir}/${config}`);
    }
    expect(configs).toContain("packages/graview-face/vitest.config.ts");
    expect(configs).toContain("packages/app/vitest.config.ts");
    const missing = [];
    const noTeardown = [];
    for (const config of configs) {
      const test = (await import(pathToFileURL(join(ROOT, config)).href)).default?.test ?? {};
      if (![test.setupFiles ?? []].flat().some((f) => basename(f) === "setup-hermetic-env.js")) missing.push(config);
      if (![test.globalSetup ?? []].flat().some((f) => basename(f) === "setup-hermetic-run.js")) noTeardown.push(config);
    }
    expect(missing, "add ../../tests/setup-hermetic-env.js to test.setupFiles").toEqual([]);
    // Without it a worker's temp directories carry no run id and outlive the run.
    expect(noTeardown, "add ../../tests/setup-hermetic-run.js to test.globalSetup").toEqual([]);
  });
});

describe("fetch recorder", () => {
  afterEach(() => {
    // These tests read the log themselves; the setupFile's check would see nothing.
    takeFetchedUrls();
  });

  it("refuses a spawned CLI's fetch and records the URL", () => {
    const url = "https://registry.npmjs.org/@n-dx/hermetic-probe";
    const report = probe([], { env: { ...process.env, PROBE_FETCH: url } });
    expect(report.fetch.error).toContain(url);
    expect(takeFetchedUrls()).toEqual([url]);
  });

  it("lets loopback through unrecorded", async () => {
    const server = createServer((_req, res) => res.end("local"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address();
      // execFileSync would block the server's event loop, so spawn async.
      const out = await new Promise((resolve, reject) => {
        execFile(
          process.execPath,
          [PROBE],
          {
            env: hermeticEnv({ ...process.env, PROBE_FETCH: `http://127.0.0.1:${port}/` }),
            encoding: "utf-8",
            windowsHide: true,
          },
          (err, stdout) => (err ? reject(err) : resolve(stdout)),
        );
      });
      expect(JSON.parse(out).fetch).toEqual({ status: 200, body: "local" });
      expect(takeFetchedUrls()).toEqual([]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("refuses a node:http request to a non-loopback host before DNS and records it", async () => {
    // The stub lookup would resolve to loopback, so only the guard stops it.
    const report = await probeAsync(hermeticEnv({ ...process.env, PROBE_HTTP: "http://example.invalid:8123/" }));
    expect(report.http.lookups).toEqual([]);
    expect(report.http.error).toContain("example.invalid:8123");
    expect(report.http.status).toBeUndefined();
    expect(takeFetchedUrls()).toEqual(["connect example.invalid:8123"]);
  });

  it("lets a node:http request to loopback through unrecorded", async () => {
    await withServer((_req, res) => res.end("local"), async (port) => {
      const report = await probeAsync(hermeticEnv({ ...process.env, PROBE_HTTP: `http://127.0.0.1:${port}/` }));
      expect(report.http).toMatchObject({ status: 200, body: "local" });
      expect(takeFetchedUrls()).toEqual([]);
    });
  });

  it("does not follow a loopback fetch's redirect off loopback, and records its target", async () => {
    let requests = 0;
    await withServer((_req, res) => {
      requests++;
      res.writeHead(302, { location: "http://example.invalid/after-redirect" }).end();
    }, async (port) => {
      const report = await probeAsync(hermeticEnv({ ...process.env, PROBE_FETCH: `http://127.0.0.1:${port}/` }));
      expect(report.fetch.error).toContain("http://example.invalid/after-redirect");
      expect(requests).toBe(1);
      expect(takeFetchedUrls()).toEqual(["http://example.invalid/after-redirect"]);
    });
  });

  it("still follows a loopback fetch's redirect that stays on loopback", async () => {
    await withServer((req, res) => {
      if (req.url === "/start") res.writeHead(302, { location: "/final" }).end();
      else if (req.url === "/final") res.end("at /final");
      else res.writeHead(404).end();
    }, async (port) => {
      const report = await probeAsync(hermeticEnv({ ...process.env, PROBE_FETCH: `http://127.0.0.1:${port}/start` }));
      expect(report.fetch).toEqual({ status: 200, body: "at /final" });
      expect(takeFetchedUrls()).toEqual([]);
    });
  });

  it("lets a spawn that opts in to the network make the request", async () => {
    // The stub lookup sends example.invalid to a loopback server: no real DNS or network.
    await withServer((req, res) => res.end(`host ${req.headers.host}`), async (port) => {
      const env = hermeticEnv({ ...process.env, PROBE_HTTP: `http://example.invalid:${port}/` }, { network: true });
      const report = await probeAsync(env);
      expect(report.http).toEqual({ status: 200, body: `host example.invalid:${port}`, lookups: ["example.invalid"] });
      expect(takeFetchedUrls()).toEqual([]);
    });
  });

  it("turns npm's registry update check off unless the spawn opts in to the network", () => {
    expect(hermeticEnv().NPM_CONFIG_UPDATE_NOTIFIER).toBe("false");
    expect(hermeticEnv(process.env, { network: true }).NPM_CONFIG_UPDATE_NOTIFIER).toBe(process.env.NPM_CONFIG_UPDATE_NOTIFIER);
  });

  it("is left out of a spawn that opts in to the network", () => {
    const env = hermeticEnv(process.env, { network: true });
    expect(env.NODE_OPTIONS ?? "").not.toContain(FETCH_RECORDER_URL);
    expect(env.NDX_TEST_FETCH_LOG).toBeUndefined();
    expect(hermeticEnv().NODE_OPTIONS).toContain(FETCH_RECORDER_URL);
  });

  it("fails the test whose spawned CLI fetched, naming the URL", () => {
    const config = join(ROOT, "tests/fixtures/hermetic/vitest.config.mjs");
    let result;
    try {
      execFileSync(process.execPath, [join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "--config", config, "network-leak"], {
        cwd: ROOT,
        encoding: "utf-8",
        stdio: "pipe",
        windowsHide: true,
      });
      result = { status: 0, output: "" };
    } catch (err) {
      result = { status: err.status, output: `${err.stdout}${err.stderr}` };
    }
    expect(result.status).toBe(1);
    expect(result.output).toContain("A spawned CLI tried to reach the network");
    expect(result.output).toContain("https://registry.npmjs.org/@n-dx/hermetic-probe");
  });
});
