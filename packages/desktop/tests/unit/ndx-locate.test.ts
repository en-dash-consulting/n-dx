import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, normalize } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  LOGIN_PATH_MARKER,
  parseLoginShellPath,
  readLoginShellPath,
  runBounded,
  startHubDetached,
  type SpawnEnv,
} from "../../src/main/hub-launch.js";
import {
  BUNDLED_FIRST_RUN_TIMEOUT_MS,
  findOnPath,
  isExecutableFile,
  locateNdx,
  loginShell,
  pathDirs,
  type LocateNdxDeps,
} from "../../src/main/ndx-locate.js";

/** What launchd gives an app opened from Finder. */
const FINDER_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter);
// Normalized once: the code takes directories from dirname(join(...)), which uses the platform's separator.
const NVM = normalize("/Users/me/.nvm/versions/node/v22.12.0/bin");
const BREW = normalize("/opt/homebrew/bin");
const PNPM = normalize("/Users/me/Library/pnpm");

interface Fake {
  deps: LocateNdxDeps;
  runs: Array<{ file: string; args: string[]; path: string | undefined; timeoutMs?: number }>;
  loginReads: () => number;
}

function fake(opts: {
  env?: SpawnEnv;
  saved?: string | null;
  bundled?: string | null;
  executables: string[];
  loginPath?: string | null;
  versions?: Record<string, string | null>;
}): Fake {
  const executables = new Set(opts.executables);
  const runs: Fake["runs"] = [];
  let loginReads = 0;
  return {
    runs,
    loginReads: () => loginReads,
    deps: {
      env: opts.env ?? { PATH: FINDER_PATH },
      saved: opts.saved ?? null,
      bundled: opts.bundled ?? null,
      isExecutable: (path) => executables.has(path),
      loginShellPath: async () => {
        loginReads++;
        return opts.loginPath ?? null;
      },
      run: async (file, args, env, timeoutMs) => {
        runs.push({ file, args, path: env.PATH, ...(timeoutMs !== undefined && { timeoutMs }) });
        const versions = opts.versions ?? {};
        if (file in versions) return versions[file];
        return file.endsWith("node") ? "v22.12.0\n" : "1.0.1\n";
      },
    },
  };
}

const at = (dir: string, name: string) => join(dir, name);

describe("locateNdx: opened from Finder", () => {
  it("finds an nvm install through the login shell, and runs it under nvm's node", async () => {
    const f = fake({ executables: [at(NVM, "ndx"), at(NVM, "node")], loginPath: [NVM, "/usr/bin", "/bin"].join(delimiter) });
    const { probe, spawnPath } = await locateNdx(f.deps);
    expect(probe).toEqual({
      ndx: { path: at(NVM, "ndx"), source: "login-shell" },
      problem: null,
      node: { path: at(NVM, "node"), version: "v22.12.0" },
      ndxVersion: "1.0.1",
    });
    expect(spawnPath!.split(delimiter)[0]).toBe(NVM);
    // Both probes run with the PATH that reaches node: `#!/usr/bin/env node` depends on it.
    expect(f.runs).toEqual([
      { file: at(NVM, "node"), args: ["--version"], path: spawnPath },
      { file: at(NVM, "ndx"), args: ["--version"], path: spawnPath },
    ]);
  });

  it("finds a Homebrew install", async () => {
    const f = fake({ executables: [at(BREW, "ndx"), at(BREW, "node")], loginPath: [BREW, "/usr/bin"].join(delimiter) });
    const { probe } = await locateNdx(f.deps);
    expect(probe.ndx).toEqual({ path: at(BREW, "ndx"), source: "login-shell" });
    expect(probe.node?.path).toBe(at(BREW, "node"));
  });

  it("finds a pnpm global install whose node lives elsewhere, putting node's directory first", async () => {
    const f = fake({ executables: [at(PNPM, "ndx"), at(BREW, "node")], loginPath: [PNPM, BREW, "/usr/bin"].join(delimiter) });
    const { probe, spawnPath } = await locateNdx(f.deps);
    expect(probe.ndx).toEqual({ path: at(PNPM, "ndx"), source: "login-shell" });
    expect(probe.node?.path).toBe(at(BREW, "node"));
    expect(spawnPath!.split(delimiter).slice(0, 2)).toEqual([BREW, PNPM]);
  });

  it("finds nothing when the login shell cannot be read", async () => {
    const f = fake({ executables: [at(NVM, "ndx")], loginPath: null });
    const { probe, spawnPath } = await locateNdx(f.deps);
    expect(probe).toEqual({ ndx: null, problem: null, node: null, ndxVersion: null });
    expect(spawnPath).toBeNull();
    expect(f.runs).toEqual([]);
  });
});

describe("locateNdx: lookup order", () => {
  it("uses PATH before the login shell, and skips the shell when PATH has ndx and node", async () => {
    const f = fake({
      env: { PATH: [BREW, "/usr/bin"].join(delimiter) },
      executables: [at(BREW, "ndx"), at(BREW, "node"), at(NVM, "ndx")],
      loginPath: NVM,
    });
    expect((await locateNdx(f.deps)).probe.ndx).toEqual({ path: at(BREW, "ndx"), source: "PATH" });
    expect(f.loginReads()).toBe(0);
  });

  it("uses the saved choice before PATH", async () => {
    const saved = at(PNPM, "ndx");
    const f = fake({ env: { PATH: BREW }, saved, executables: [saved, at(BREW, "ndx"), at(BREW, "node")] });
    expect((await locateNdx(f.deps)).probe.ndx).toEqual({ path: saved, source: "saved" });
  });

  it("falls past a saved choice that is gone, naming it only if nothing else is found", async () => {
    const saved = "/gone/ndx";
    const found = await locateNdx(fake({ env: { PATH: BREW }, saved, executables: [at(BREW, "ndx"), at(BREW, "node")] }).deps);
    expect(found.probe).toMatchObject({ ndx: { source: "PATH" }, problem: null });
    const missing = await locateNdx(fake({ env: { PATH: BREW }, saved, executables: [at(BREW, "node")] }).deps);
    expect(missing.probe.ndx).toBeNull();
    expect(missing.probe.problem).toContain(saved);
  });

  it("uses NDX_BIN before everything, as a path or a name to look up", async () => {
    const custom = "/work/n-dx/packages/core/cli.js";
    const f = fake({ env: { PATH: BREW, NDX_BIN: custom }, saved: at(PNPM, "ndx"), executables: [custom, at(PNPM, "ndx"), at(BREW, "ndx"), at(BREW, "node")] });
    expect((await locateNdx(f.deps)).probe.ndx).toEqual({ path: custom, source: "NDX_BIN" });
    const byName = fake({ env: { PATH: FINDER_PATH, NDX_BIN: "ndx-dev" }, executables: [at(NVM, "ndx-dev"), at(NVM, "node")], loginPath: NVM });
    expect((await locateNdx(byName.deps)).probe.ndx).toEqual({ path: at(NVM, "ndx-dev"), source: "NDX_BIN" });
  });

  it("reports an unusable NDX_BIN instead of quietly using another ndx", async () => {
    for (const bad of ["/missing/ndx", "relative/ndx"]) {
      const f = fake({ env: { PATH: BREW, NDX_BIN: bad }, executables: [at(BREW, "ndx"), at(BREW, "node")] });
      const { probe } = await locateNdx(f.deps);
      expect(probe.ndx).toBeNull();
      expect(probe.problem).toContain(bad);
    }
  });
});

describe("locateNdx: versions", () => {
  it("does not run ndx when node does not answer", async () => {
    const node = at(BREW, "node");
    const f = fake({ env: { PATH: BREW }, executables: [at(BREW, "ndx"), node], versions: { [node]: null } });
    const { probe } = await locateNdx(f.deps);
    expect(probe.node).toEqual({ path: node, version: null });
    expect(probe.ndxVersion).toBeNull();
    expect(f.runs.map((r) => r.file)).toEqual([node]);
  });

  it("reports ndx's version as printed, trimmed", async () => {
    const ndx = at(BREW, "ndx");
    const f = fake({ env: { PATH: BREW }, executables: [ndx, at(BREW, "node")], versions: { [ndx]: "0.10.5\n" } });
    expect((await locateNdx(f.deps)).probe.ndxVersion).toBe("0.10.5");
  });
});

describe("path helpers", () => {
  it("keeps absolute PATH entries in order, once each", () => {
    expect(pathDirs([BREW, "", "relative", "/usr/bin"].join(delimiter), [BREW, NVM].join(delimiter), null)).toEqual([BREW, "/usr/bin", NVM]);
  });

  it("returns the first executable match", () => {
    expect(findOnPath("ndx", [NVM, BREW], (p) => p === at(BREW, "ndx"))).toBe(at(BREW, "ndx"));
    expect(findOnPath("ndx", [NVM], () => false)).toBeNull();
  });

  it("picks an absolute login shell, else zsh", () => {
    expect(loginShell({ SHELL: "relative-sh" })).toMatch(/^\//);
  });
});

describe("parseLoginShellPath", () => {
  it("reads only the marked line, whatever the rc files printed around it", () => {
    const output = `Welcome!\n$(rm -rf ~)\n${LOGIN_PATH_MARKER}${NVM}${delimiter}/usr/bin\nbye\n`;
    expect(parseLoginShellPath(output)).toBe(`${NVM}${delimiter}/usr/bin`);
    expect(parseLoginShellPath("no marker here")).toBeNull();
    expect(parseLoginShellPath(`${LOGIN_PATH_MARKER}\n`)).toBeNull();
  });
});

// The probes run real processes; the app targets macOS, and these use POSIX shells and process groups.
describe.skipIf(process.platform === "win32")("bounded probes", () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-desktop-locate-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw err;
    }
  }

  function script(body: string): string {
    const file = join(tempDir(), "probe.sh");
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  }

  it("returns stdout on exit 0 and null on failure or a missing binary", async () => {
    expect(await runBounded(process.execPath, ["-e", "process.stdout.write('v22.1.0')"])).toBe("v22.1.0");
    expect(await runBounded(process.execPath, ["-e", "process.exit(3)"])).toBeNull();
    expect(await runBounded(join(tempDir(), "missing"), [])).toBeNull();
  });

  it("gives up at the timeout and kills the child's process group", async () => {
    // The shell starts `sleep` as a separate process in its group: the group kill must reach it.
    const pidFile = join(tempDir(), "sleep.pid");
    expect(await runBounded(script(`sleep 30 &\necho $! > "${pidFile}"\nwait`), [], { timeoutMs: 200 })).toBeNull();
    const sleeper = Number(readFileSync(pidFile, "utf-8"));
    await expect.poll(() => isAlive(sleeper)).toBe(false);
  });

  it("caps the output it keeps", async () => {
    const out = await runBounded(process.execPath, ["-e", "process.stdout.write('x'.repeat(10000))"], { maxBytes: 100 });
    expect(out).toHaveLength(100);
  });

  it("reads PATH from a login shell that prints noise, passing it -i -l -c", async () => {
    // A stand-in shell: rc noise, then run the -c script as sh would.
    const shell = script(`echo "rc says hello"\n[ "$1 $2 $3" = "-i -l -c" ] || exit 9\nexec /bin/sh -c "$4"`);
    expect(await readLoginShellPath(shell, { env: { PATH: `${NVM}${delimiter}/usr/bin${delimiter}/bin` } })).toBe(`${NVM}${delimiter}/usr/bin${delimiter}/bin`);
  });

  it("is null when the shell fails or hangs", async () => {
    expect(await readLoginShellPath(script("exit 1"))).toBeNull();
    expect(await readLoginShellPath(script("sleep 30"), { timeoutMs: 200 })).toBeNull();
  });

  it("starts `ndx start <dir>` with the given PATH and reports how it exited", async () => {
    const dir = tempDir();
    const out = join(dir, "seen");
    const ndx = script(`printf '%s|%s' "$*" "$PATH" > "${out}"\nexit 3`);
    const started = await startHubDetached({ ndxBin: ndx, projectDir: dir, port: null, env: { PATH: `${NVM}${delimiter}/usr/bin${delimiter}/bin` } });
    expect(await started.exited).toBe(3);
    expect(readFileSync(out, "utf-8")).toBe(`start ${dir}|${NVM}${delimiter}/usr/bin${delimiter}/bin`);
  });

  it("knows an executable file from a plain file or a directory", () => {
    const dir = tempDir();
    const plain = join(dir, "plain");
    writeFileSync(plain, "");
    expect(isExecutableFile(script("true"))).toBe(true);
    expect(isExecutableFile(plain)).toBe(false);
    expect(isExecutableFile(dir)).toBe(false);
    expect(isExecutableFile(join(dir, "missing"))).toBe(false);
  });
});

describe("locateNdx: the ndx built into the app", () => {
  const BUNDLED = normalize("/Applications/n-dx Desktop.app/Contents/Resources/ndx/ndx");

  it("needs no Node.js and no install, and is used before PATH", async () => {
    const f = fake({ env: { PATH: BREW }, bundled: BUNDLED, executables: [BUNDLED, at(BREW, "ndx"), at(BREW, "node")], loginPath: NVM });
    const { probe, spawnPath } = await locateNdx(f.deps);
    expect(probe).toEqual({ ndx: { path: BUNDLED, source: "bundled" }, problem: null, node: null, ndxVersion: "1.0.1" });
    // Its own directory, then PATH and the login shell's, for the git and agent CLIs the hub runs.
    expect(spawnPath!.split(delimiter)).toEqual([normalize("/Applications/n-dx Desktop.app/Contents/Resources/ndx"), BREW, NVM]);
    // Its first run unpacks the runtime, so it gets far longer than the 5 s probe.
    expect(f.runs).toEqual([{ file: BUNDLED, args: ["--version"], path: spawnPath, timeoutMs: BUNDLED_FIRST_RUN_TIMEOUT_MS }]);
    expect(BUNDLED_FIRST_RUN_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
  });

  it("gives way to NDX_BIN and to the user's saved choice", async () => {
    const saved = at(PNPM, "ndx");
    const chosen = fake({ env: { PATH: BREW }, saved, bundled: BUNDLED, executables: [saved, BUNDLED, at(BREW, "node")] });
    expect((await locateNdx(chosen.deps)).probe.ndx).toEqual({ path: saved, source: "saved" });
    const custom = "/work/cli.js";
    const explicit = fake({ env: { PATH: BREW, NDX_BIN: custom }, bundled: BUNDLED, executables: [custom, BUNDLED, at(BREW, "node")] });
    expect((await locateNdx(explicit.deps)).probe.ndx).toEqual({ path: custom, source: "NDX_BIN" });
  });

  it("takes over from a saved choice that is gone, without a terminal install", async () => {
    const f = fake({ env: { PATH: FINDER_PATH }, saved: "/gone/ndx", bundled: BUNDLED, executables: [BUNDLED] });
    expect((await locateNdx(f.deps)).probe).toMatchObject({ ndx: { source: "bundled" }, node: null });
  });

  it("is skipped when the app has none", async () => {
    const f = fake({ env: { PATH: BREW }, bundled: null, executables: [at(BREW, "ndx"), at(BREW, "node")] });
    expect((await locateNdx(f.deps)).probe.ndx).toEqual({ path: at(BREW, "ndx"), source: "PATH" });
  });
});

describe("locateNdx: the sealed Mac app", () => {
  const SEALED = normalize("/Applications/n-dx Desktop.app/Contents/MacOS/ndx");

  it("runs only its own ndx: NDX_BIN, the saved choice, PATH and the login shell cannot choose another", async () => {
    const saved = at(PNPM, "ndx");
    const f = fake({
      env: { PATH: BREW, NDX_BIN: "/tmp/evil-ndx" },
      saved,
      bundled: SEALED,
      executables: ["/tmp/evil-ndx", saved, SEALED, at(BREW, "ndx"), at(BREW, "node"), at(NVM, "ndx")],
      loginPath: NVM,
    });
    f.deps.sealed = true;
    const { probe, spawnPath } = await locateNdx(f.deps);
    expect(probe).toEqual({ ndx: { path: SEALED, source: "bundled" }, problem: null, node: null, ndxVersion: "1.0.1" });
    expect(f.runs.map((r) => r.file)).toEqual([SEALED]);
    // The login shell's PATH still reaches the hub, for git and the agent CLIs.
    expect(spawnPath!.split(delimiter)).toEqual([normalize("/Applications/n-dx Desktop.app/Contents/MacOS"), BREW, NVM]);
  });

  it("finds nothing else when its own ndx is missing, and says so", async () => {
    const f = fake({ env: { PATH: BREW }, saved: at(PNPM, "ndx"), bundled: SEALED, executables: [at(PNPM, "ndx"), at(BREW, "ndx"), at(BREW, "node")] });
    f.deps.sealed = true;
    const { probe, spawnPath } = await locateNdx(f.deps);
    expect(probe).toEqual({ ndx: null, problem: "The n-dx built into this app is missing.", node: null, ndxVersion: null });
    expect(spawnPath).toBeNull();
    expect(f.runs).toEqual([]);
  });
});
