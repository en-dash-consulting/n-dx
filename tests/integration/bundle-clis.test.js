/**
 * scripts/bundle-clis.mjs: the rex and hench CLIs bundled into an installed
 * node_modules, as scripts/build-exe.mjs does to its staged install.
 *
 * The install here is a copy of the built packages (package.json + dist) with
 * their third-party dependencies linked from the workspace, so a bundle is
 * checked against the same CLIs unbundled. A second install holds rex and
 * hench bundled as the release workflow's `--checkout` step does, packed with
 * pnpm and extracted, since publishing cannot be tried before a release.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cpSync,
  existsSync,
  mkdirSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSyncCli, spawnSyncCli } from "../../packages/core/win-spawn.js";
import {
  BUNDLED_CLIS,
  CHUNK_DIR,
  bundleClis,
  bundlePackages,
  checkoutPackageDirs,
  esbuildOptions,
  loadEsbuild,
} from "../../scripts/bundle-clis.mjs";
import { RM_RETRY, removeTempDirSync } from "../temp-dir.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
/** The @n-dx packages rex and hench load at run time. */
const PACKAGES = ["lang-kit", "llm-client", "rex", "hench"];
const quiet = () => {};

/** Hard-link every file under `src` into `dest`, as `pnpm deploy` does for injected workspace packages. */
function linkTree(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    if (entry.isDirectory()) linkTree(join(src, entry.name), join(dest, entry.name));
    else linkSync(join(src, entry.name), join(dest, entry.name));
  }
}

/**
 * A node_modules holding PACKAGES, their dependencies linked from the
 * workspace. Each package is copied to `<base>/source/<pkg>` (a stand-in for
 * the checkout) and hard-linked into the install from there.
 */
function makeInstall(base) {
  const modules = join(base, "node_modules");
  mkdirSync(join(modules, "@n-dx"), { recursive: true });
  for (const pkg of PACKAGES) {
    const src = join(ROOT, "packages", pkg);
    const source = join(base, "source", pkg);
    mkdirSync(source, { recursive: true });
    cpSync(join(src, "package.json"), join(source, "package.json"));
    cpSync(join(src, "dist"), join(source, "dist"), { recursive: true, filter: (f) => !f.endsWith(".map") && !/\.d\.ts$/.test(f) });
    linkTree(source, join(modules, "@n-dx", pkg));
    linkThirdPartyDeps(modules, pkg);
  }
  return modules;
}

/** Link the third-party dependencies of packages/`pkg` from the workspace into `modules`. */
function linkThirdPartyDeps(modules, pkg) {
  const src = join(ROOT, "packages", pkg);
  const deps = JSON.parse(readFileSync(join(src, "package.json"), "utf8")).dependencies ?? {};
  for (const dep of Object.keys(deps)) {
    if (dep.startsWith("@n-dx/") || existsSync(join(modules, dep))) continue;
    mkdirSync(dirname(join(modules, dep)), { recursive: true });
    symlinkSync(realpathSync(join(src, "node_modules", dep)), join(modules, dep), "junction");
  }
}

function cli(modules, name) {
  return join(modules, "@n-dx", name, "dist", "cli", "index.js");
}

function run(entry, args, { cwd, env = {} } = {}) {
  const res = spawnSyncCli(process.execPath, [entry, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
    env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", NDX_CLI_PATH: "", N_DX_CLI_PATH: "", NDX_VERSION: "", ...env },
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function filesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

function snapshot(dir) {
  return Object.fromEntries(filesUnder(dir).map((f) => [relative(dir, f), statSync(f).mtimeMs + ":" + readFileSync(f).length]));
}

describe("bundleClis on a temporary install", () => {
  let base;
  let modules;
  let project;
  let checkoutBefore;
  const before = {};
  const sourceEntries = {};

  beforeAll(async () => {
    checkoutBefore = { rex: snapshot(join(ROOT, "packages/rex/dist")), hench: snapshot(join(ROOT, "packages/hench/dist")) };
    base = mkdtempSync(join(tmpdir(), "ndx-bundle-clis-test-"));
    modules = makeInstall(base);
    for (const name of BUNDLED_CLIS) sourceEntries[name] = readFileSync(cli(modules, name), "utf8");
    project = join(base, "project");
    mkdirSync(project);
    const init = run(cli(modules, "rex"), ["init", "."], { cwd: project });
    expect(init.status, init.stderr).toBe(0);

    before.rexHelp = run(cli(modules, "rex"), ["--help"], { cwd: project });
    before.rexStatus = run(cli(modules, "rex"), ["status", "."], { cwd: project });
    before.henchHelp = run(cli(modules, "hench"), ["--help"], { cwd: project });

    await bundleClis(modules, { log: quiet });
  }, 240_000);

  afterAll(() => {
    if (base) removeTempDirSync(base);
  });

  it("starts each CLI from a bundle at dist/cli/index.js and keeps the original modules", () => {
    for (const name of BUNDLED_CLIS) {
      const dist = join(modules, "@n-dx", name, "dist");
      const entry = readFileSync(join(dist, "cli", "index.js"), "utf8");
      expect(entry.startsWith("#!/usr/bin/env node")).toBe(true);
      expect(entry).toContain(`../${CHUNK_DIR}/`);
      expect(readdirSync(join(dist, CHUNK_DIR)).some((f) => f.endsWith(".js"))).toBe(true);
      expect(existsSync(join(dist, "public.js"))).toBe(true);
    }
  });

  it("puts every bundled file two levels below the package root", () => {
    // hench resolves its package.json, its package root and the rex CLI by
    // fixed `..` steps from its own file; those hold only at this depth.
    for (const name of BUNDLED_CLIS) {
      const pkg = join(modules, "@n-dx", name);
      const chunks = filesUnder(join(pkg, "dist", CHUNK_DIR));
      for (const file of [join(pkg, "dist", "cli", "index.js"), ...chunks]) {
        expect(relative(pkg, dirname(file)).split(sep)).toHaveLength(2);
      }
    }
  });

  it("gives the same output and exit code as the unbundled CLIs", () => {
    const after = {
      rexHelp: run(cli(modules, "rex"), ["--help"], { cwd: project }),
      rexStatus: run(cli(modules, "rex"), ["status", "."], { cwd: project }),
      henchHelp: run(cli(modules, "hench"), ["--help"], { cwd: project }),
    };
    for (const key of Object.keys(after)) {
      expect(before[key].status, `${key} unbundled`).toBe(0);
      expect(after[key]).toEqual(before[key]);
    }
  });

  it("keeps third-party licence comments", async () => {
    // No dependency of rex or hench carries one today, so a licensed package
    // is bundled with the CLIs' options, in both a static and a lazy import.
    const dep = join(base, "licence", "node_modules", "licensed-dep");
    mkdirSync(dep, { recursive: true });
    writeFileSync(join(dep, "package.json"), '{"name":"licensed-dep","type":"module","main":"index.js"}');
    writeFileSync(join(dep, "index.js"), "/*! licensed-dep v1 | (c) Example | MIT */\nexport const a = 1;\n");
    writeFileSync(join(dep, "lazy.js"), "/**\n * @license lazy-dep (c) Example, MIT\n */\nexport const b = 2;\n");
    const entry = join(base, "licence", "entry.js");
    writeFileSync(entry, 'import { a } from "licensed-dep";\nconst { b } = await import("licensed-dep/lazy.js");\nconsole.log(a + b);\n');
    const out = join(base, "licence", "out");
    await loadEsbuild().build(esbuildOptions(entry, out));
    const text = filesUnder(out).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(text).toContain("licensed-dep v1 | (c) Example | MIT");
    expect(text).toContain("@license lazy-dep (c) Example, MIT");
  });

  it("lets bundled hench find its version, its package root and the rex CLI beside it", async () => {
    // A probe bundled with the CLI's options, so hench's modules run from
    // chunks in dist/bundle/ (dynamic imports) as the CLI bundle's code does.
    const henchPkg = join(modules, "@n-dx", "hench");
    const source = join(henchPkg, "dist", "cli", "probe-source.js");
    writeFileSync(
      source,
      [
        'const { resolveNdxVersion } = await import("../process/toolchain-identity.js");',
        'const { resolveLauncherCli } = await import("../process/agent-mcp-config.js");',
        'const { resolveRexCli } = await import("../cli/slug-migration-offer.js");',
        "const core = process.argv[2];",
        "console.log(JSON.stringify({",
        "  version: resolveNdxVersion(),",
        "  launcher: resolveLauncherCli({ NDX_CLI_PATH: core }),",
        "  rex: resolveRexCli({}),",
        "}));",
      ].join("\n"),
    );
    const out = join(base, "probe-out");
    await loadEsbuild().build(esbuildOptions(source, out, "cli/probe"));
    cpSync(join(out, CHUNK_DIR), join(henchPkg, "dist", CHUNK_DIR), { recursive: true });
    const probe = join(henchPkg, "dist", "cli", "probe.js");
    cpSync(join(out, "cli", "probe.js"), probe);
    expect(readFileSync(probe, "utf8")).not.toContain("../process/");
    // A core install beside hench: resolveLauncherCli accepts it only when the
    // hench it reaches is the one running (its own package root).
    const coreCli = join(modules, "@n-dx", "core", "cli.js");
    mkdirSync(dirname(coreCli), { recursive: true });
    writeFileSync(coreCli, "");
    writeFileSync(join(modules, "@n-dx", "core", "package.json"), '{"name":"@n-dx/core","type":"module"}');

    const res = run(probe, [coreCli], { cwd: project });
    expect(res.status, res.stderr).toBe(0);
    const found = JSON.parse(res.stdout);
    const version = JSON.parse(readFileSync(join(henchPkg, "package.json"), "utf8")).version;
    expect(found.version).toBe(version);
    expect(found.launcher.usable).toBe(true);
    expect(realpathSync(found.rex.args[0])).toBe(realpathSync(cli(modules, "rex")));
  });

  it("leaves the hard-linked source of each package unchanged", () => {
    for (const name of BUNDLED_CLIS) {
      const source = join(base, "source", name, "dist");
      expect(readFileSync(join(source, "cli", "index.js"), "utf8")).toBe(sourceEntries[name]);
      expect(existsSync(join(source, CHUNK_DIR))).toBe(false);
    }
  });

  it("leaves the checkout's packages/rex/dist and packages/hench/dist unchanged", () => {
    expect(snapshot(join(ROOT, "packages/rex/dist"))).toEqual(checkoutBefore.rex);
    expect(snapshot(join(ROOT, "packages/hench/dist"))).toEqual(checkoutBefore.hench);
  });
});

/** git in `cwd` with fixed identity and dates, so two copies of a repository stay identical. */
function git(cwd, ...args) {
  return execFileSyncCli("git", ["-c", "user.email=dev@example.com", "-c", "user.name=Dev", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_DATE: "2026-10-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-10-01T00:00:00Z" },
  });
}

/**
 * A git repository whose v2 PRD has one finished change merged into main
 * with its trailer, so `rex release stamp` has something to stamp.
 */
function landedChangeRepo(repo) {
  const change = "c0000000-0000-4000-8000-000000000001";
  const task = "c0000000-0000-4000-8000-000000000002";
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  cpSync(join(ROOT, "packages/rex/tests/fixtures/v2-tree"), join(repo, ".rex"), { recursive: true });
  const state = join(repo, ".rex/changes/add-apple-pay/state.yaml");
  const text = readFileSync(state, "utf8").replace(/\r\n/g, "\n").replace('status: "in_progress"', 'status: "completed"');
  writeFileSync(
    state,
    `${text.trimEnd()}\n  "${task}":\n    status: "completed"\n    startedAt: "2026-10-01T09:00:00.000Z"\n    completedAt: "2026-10-02T09:00:00.000Z"\n`,
  );
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "Initial commit");
  git(repo, "checkout", "-q", "-b", "feature");
  writeFileSync(join(repo, "work.txt"), "work\n");
  git(repo, "add", "work.txt");
  git(repo, "commit", "-q", "-m", "Add Apple Pay", "-m", `N-DX-Item: ${change}`);
  git(repo, "checkout", "-q", "main");
  git(repo, "merge", "--no-ff", "-q", "-m", "Merge feature", "feature");
  return change;
}

describe("rex and hench packed with bundles", () => {
  let base;
  let modules;
  let project;
  const packed = {};

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), "ndx-bundle-clis-pack-"));
    // A workspace like the release runner's checkout: the built packages, the
    // repository's .npmrc (ignore-scripts), and each package's dependencies.
    const ws = join(base, "workspace");
    mkdirSync(join(ws, "packages"), { recursive: true });
    cpSync(join(ROOT, ".npmrc"), join(ws, ".npmrc"));
    writeFileSync(join(ws, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n");
    writeFileSync(join(ws, "package.json"), '{"name":"bundle-pack-test","private":true}\n');
    for (const pkg of PACKAGES) {
      const dir = join(ws, "packages", pkg);
      mkdirSync(dir);
      cpSync(join(ROOT, "packages", pkg, "package.json"), join(dir, "package.json"));
      if (!BUNDLED_CLIS.includes(pkg)) continue;
      // Source maps and the build stamp included, so `files` has to leave them out.
      cpSync(join(ROOT, "packages", pkg, "dist"), join(dir, "dist"), { recursive: true });
      symlinkSync(join(ROOT, "packages", pkg, "node_modules"), join(dir, "node_modules"), "junction");
    }
    await bundlePackages(Object.fromEntries(BUNDLED_CLIS.map((n) => [n, join(ws, "packages", n)])), { log: quiet });

    // Pack as `changeset publish` does (pnpm), then extract each tarball the
    // way an install lays it out; the other @n-dx packages and third-party
    // dependencies come from the workspace.
    modules = join(base, "install", "node_modules");
    for (const pkg of PACKAGES) {
      const dest = join(modules, "@n-dx", pkg);
      mkdirSync(dest, { recursive: true });
      linkThirdPartyDeps(modules, pkg);
      if (!BUNDLED_CLIS.includes(pkg)) {
        cpSync(join(ROOT, "packages", pkg, "package.json"), join(dest, "package.json"));
        cpSync(join(ROOT, "packages", pkg, "dist"), join(dest, "dist"), { recursive: true });
        continue;
      }
      const out = execFileSyncCli("pnpm", ["pack", "--json", "--pack-destination", base], {
        cwd: join(ws, "packages", pkg),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      const report = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
      packed[pkg] = report.files.map((f) => f.path);
      execFileSyncCli("tar", ["-xzf", report.filename, "-C", dest, "--strip-components=1"], { cwd: base });
    }
    project = join(base, "project");
    mkdirSync(project);
    const init = run(cli(modules, "rex"), ["init", "."], { cwd: project });
    expect(init.status, init.stderr).toBe(0);
  }, 240_000);

  afterAll(() => {
    if (base) removeTempDirSync(base);
  });

  it("ships dist/bundle and the bundled entry, and no source map or build stamp", () => {
    for (const name of BUNDLED_CLIS) {
      const files = packed[name];
      expect(files.some((f) => f.startsWith(`dist/${CHUNK_DIR}/`) && f.endsWith(".js")), name).toBe(true);
      expect(files).toContain("dist/public.js");
      expect(files.filter((f) => f.endsWith(".map")), name).toEqual([]);
      expect(files).not.toContain("dist/.build-stamp.json");
      expect(readFileSync(cli(modules, name), "utf8")).toContain(`../${CHUNK_DIR}/`);
    }
  });

  it("runs rex --help, rex status and hench --help from the install as the unbundled CLIs do", () => {
    const checkout = (name) => join(ROOT, "packages", name, "dist", "cli", "index.js");
    for (const [name, args] of [["rex", ["--help"]], ["rex", ["status", "."]], ["hench", ["--help"]]]) {
      const unbundled = run(checkout(name), args, { cwd: project });
      expect(unbundled.status, `${name} ${args[0]} unbundled: ${unbundled.stderr}`).toBe(0);
      expect(run(cli(modules, name), args, { cwd: project }), `${name} ${args[0]}`).toEqual(unbundled);
    }
  });

  it("still imports @n-dx/rex and @n-dx/hench as libraries, with the checkout's exports", async () => {
    // A file beside node_modules, so both packages resolve from the install.
    // Not `-e`: cmd.exe cannot take an argument with a line break.
    const script = join(dirname(modules), "library-exports.mjs");
    writeFileSync(
      script,
      [
        "const names = async (s) => Object.keys(await import(s)).sort();",
        'console.log(JSON.stringify({ rex: await names("@n-dx/rex"), hench: await names("@n-dx/hench") }));',
      ].join("\n"),
    );
    const res = spawnSyncCli(process.execPath, [script], {
      cwd: dirname(modules),
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
    expect(res.status, res.stderr).toBe(0);
    const found = JSON.parse(res.stdout);
    for (const name of BUNDLED_CLIS) {
      const expected = Object.keys(await import(pathToFileURL(join(ROOT, "packages", name, "dist", "public.js")).href)).sort();
      expect(expected.length, name).toBeGreaterThan(0);
      expect(found[name], name).toEqual(expected);
    }
  });

  it("stamps a release with rex release stamp as the unbundled CLI does", () => {
    const original = join(base, "stamp", "original");
    const change = landedChangeRepo(original);
    const results = {};
    for (const [label, entry] of [["unbundled", join(ROOT, "packages/rex/dist/cli/index.js")], ["bundled", cli(modules, "rex")]]) {
      const repo = join(base, "stamp", label);
      cpSync(original, repo, { recursive: true });
      // As the release job's version script runs it: from the repository root.
      const res = run(entry, ["release", "stamp", "1.0.0", ".", "--format=json"], { cwd: repo });
      const prd = join(repo, ".rex");
      const files = Object.fromEntries(
        filesUnder(prd)
          .map((f) => relative(prd, f).split(sep).join("/"))
          .filter((f) => !f.startsWith(".cache/"))
          .map((f) => [f, readFileSync(join(prd, f), "utf8")]),
      );
      results[label] = { ...res, files };
    }
    const { unbundled, bundled } = results;
    expect(unbundled.status, unbundled.stderr).toBe(0);
    expect(JSON.parse(unbundled.stdout).stamped).toEqual([change]);
    expect(unbundled.files["changes/add-apple-pay/state.yaml"]).toMatch(/shippedIn: "?1\.0\.0"?/);
    expect(bundled).toEqual(unbundled);
  });
});

describe("bundleClis refusals and failures", () => {
  const temps = [];
  const temp = (prefix) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    temps.push(dir);
    return dir;
  };
  afterAll(() => {
    for (const dir of temps) removeTempDirSync(dir);
  });

  /** A minimal install: each CLI prints its name. */
  function fakeInstall(dir) {
    const modules = join(dir, "node_modules");
    for (const name of BUNDLED_CLIS) {
      mkdirSync(join(modules, "@n-dx", name, "dist", "cli"), { recursive: true });
      writeFileSync(cli(modules, name), `#!/usr/bin/env node\nconsole.log("${name}");\n`);
    }
    return modules;
  }

  /** An esbuild that writes `entries[name]` (default: an empty module) and one chunk per CLI. */
  function fakeEsbuild(entries = {}) {
    return {
      build: async (opts) => {
        const name = BUNDLED_CLIS.find((n) => opts.entryPoints[0].in.includes(`${sep}${n}${sep}dist${sep}`));
        mkdirSync(join(opts.outdir, "cli"), { recursive: true });
        mkdirSync(join(opts.outdir, CHUNK_DIR), { recursive: true });
        writeFileSync(join(opts.outdir, "cli", "index.js"), entries[name] ?? "\n");
        writeFileSync(join(opts.outdir, CHUNK_DIR, "chunk.js"), "\n");
      },
    };
  }

  const chunkDir = (modules, name) => join(modules, "@n-dx", name, "dist", CHUNK_DIR);
  const readEntries = (modules) => BUNDLED_CLIS.map((name) => readFileSync(cli(modules, name), "utf8"));

  it("refuses an install that resolves into the checkout's packages/", async () => {
    const modules = join(temp("ndx-bundle-clis-refuse-"), "node_modules");
    mkdirSync(join(modules, "@n-dx"), { recursive: true });
    for (const name of BUNDLED_CLIS) symlinkSync(join(ROOT, "packages", name), join(modules, "@n-dx", name), "junction");
    const esbuild = { build: () => { throw new Error("must not build"); } };
    await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(/refusing to bundle into the checkout/);
  });

  // The build throws, so the checkout is not written even if the guard misses.
  it.each(BUNDLED_CLIS.flatMap((name) => [[name, "dist"], [name, join("dist", "cli")]]))(
    "refuses an install whose %s %s links into the checkout, before building anything",
    async (name, part) => {
      const modules = fakeInstall(temp("ndx-bundle-clis-link-"));
      const link = join(modules, "@n-dx", name, part);
      rmSync(link, { recursive: true, ...RM_RETRY });
      symlinkSync(join(ROOT, "packages", name, part), link, "junction");
      const other = join(modules, "@n-dx", BUNDLED_CLIS.find((n) => n !== name));
      const otherBefore = snapshot(other);
      let builds = 0;
      const esbuild = { build: () => { builds += 1; throw new Error("must not build"); } };
      await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(/refusing to bundle into the checkout/);
      expect(builds).toBe(0);
      expect(snapshot(other)).toEqual(otherBefore);
    },
  );

  it("refuses a dist/bundle that is a dangling link", async () => {
    const dir = temp("ndx-bundle-clis-dangling-");
    const modules = fakeInstall(dir);
    symlinkSync(join(dir, "elsewhere"), chunkDir(modules, "hench"), "junction");
    await expect(bundleClis(modules, { esbuild: fakeEsbuild(), log: quiet })).rejects.toThrow(/already exists/);
    expect(existsSync(join(dir, "elsewhere"))).toBe(false);
  });

  it("bundles the checkout's packages only when allowCheckout is given", async () => {
    // The build throws, so the checkout is never written either way.
    const esbuild = { build: () => { throw new Error("stopped before writing"); } };
    await expect(bundlePackages(checkoutPackageDirs(), { esbuild, log: quiet })).rejects.toThrow(
      /refusing to bundle into the checkout: .* \(only --checkout allows that\)/,
    );
    await expect(bundlePackages(checkoutPackageDirs(), { esbuild, log: quiet, allowCheckout: true })).rejects.toThrow(
      "could not bundle @n-dx/rex: stopped before writing",
    );
  });

  it("is never part of a package's build: no package.json script runs it", () => {
    const manifests = [join(ROOT, "package.json"), ...readdirSync(join(ROOT, "packages")).map((d) => join(ROOT, "packages", d, "package.json"))];
    for (const file of manifests.filter((f) => existsSync(f))) {
      const scripts = JSON.parse(readFileSync(file, "utf8")).scripts ?? {};
      for (const [name, command] of Object.entries(scripts)) {
        expect(command, `${relative(ROOT, file)} scripts.${name}`).not.toMatch(/bundle-clis/);
      }
    }
  });

  const toLf = (text) => text.replace(/\r\n/g, "\n");
  const releaseWorkflow = () => toLf(readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8"));

  /** The `release` job of a release.yml, up to the job after it, with LF line endings. */
  function releaseJob(workflow) {
    const text = toLf(workflow);
    const [start, end] = ["release", "validate-oidc"].map((name) => {
      const i = text.indexOf(`\n  ${name}:\n`);
      expect(i, `release.yml has no "${name}" job`).toBeGreaterThan(-1);
      return i;
    });
    expect(end, 'the "validate-oidc" job must follow "release"').toBeGreaterThan(start);
    return text.slice(start, end);
  }

  // Windows checks release.yml out with CRLF.
  it.each([["LF", "\n"], ["CRLF", "\r\n"]])("is a release workflow step after the build and before publishing (%s)", (_label, eol) => {
    const job = releaseJob(releaseWorkflow().replaceAll("\n", eol));
    const at = (text) => {
      const i = job.indexOf(text);
      expect(i, text).toBeGreaterThan(-1);
      return i;
    };
    const bundle = at("run: node scripts/bundle-clis.mjs --checkout");
    expect(at("run: pnpm build")).toBeLessThan(bundle);
    expect(bundle).toBeLessThan(at("uses: changesets/action@"));
    // A failing step must stop the job.
    const step = job.slice(job.lastIndexOf("- name:", bundle), bundle);
    expect(step).not.toMatch(/continue-on-error/);
  });

  it.each(["release", "validate-oidc"])("names the %s job when release.yml no longer has it", (name) => {
    const renamed = releaseWorkflow().replace(`\n  ${name}:\n`, `\n  ${name}-renamed:\n`);
    expect(() => releaseJob(renamed)).toThrow(`release.yml has no "${name}" job`);
  });

  it("installs nothing when one bundle cannot be made", async () => {
    const modules = fakeInstall(temp("ndx-bundle-clis-fail-"));
    const originals = BUNDLED_CLIS.map((name) => readFileSync(cli(modules, name), "utf8"));
    const esbuild = {
      build: async (opts) => {
        if (opts.entryPoints[0].in.includes(`${sep}hench${sep}`)) {
          throw Object.assign(new Error("Build failed"), { errors: [{ text: 'Could not resolve "missing-dep"' }] });
        }
        mkdirSync(join(opts.outdir, "cli"), { recursive: true });
        mkdirSync(join(opts.outdir, CHUNK_DIR), { recursive: true });
        writeFileSync(join(opts.outdir, "cli", "index.js"), "bundled\n");
      },
    };
    await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(
      'could not bundle @n-dx/hench: Could not resolve "missing-dep"',
    );
    BUNDLED_CLIS.forEach((name, i) => {
      expect(readFileSync(cli(modules, name), "utf8")).toBe(originals[i]);
      expect(existsSync(join(modules, "@n-dx", name, "dist", CHUNK_DIR))).toBe(false);
    });
  });

  it("restores the originals when an installed bundle does not start", async () => {
    const modules = fakeInstall(temp("ndx-bundle-clis-smoke-"));
    const originals = readEntries(modules);
    const esbuild = fakeEsbuild({ hench: 'throw new Error("boom");\n' });
    await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(/the @n-dx\/hench bundle does not start .*boom/);
    expect(readEntries(modules)).toEqual(originals);
    for (const name of BUNDLED_CLIS) expect(existsSync(chunkDir(modules, name))).toBe(false);
  });

  it("reports the error line without a carriage return when stderr uses CRLF", async () => {
    const modules = fakeInstall(temp("ndx-bundle-clis-crlf-"));
    const stderr = "file.js:1\r\nError: boom\r\n    at file.js:1\r\n";
    const esbuild = fakeEsbuild({ hench: `process.stderr.write(${JSON.stringify(stderr)});\nprocess.exitCode = 1;\n` });
    await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(
      /^the @n-dx\/hench bundle does not start \(Error: boom\)$/,
    );
  });

  it("undoes both packages when hench's entry cannot be written, and succeeds once that is cleared", async () => {
    const modules = fakeInstall(temp("ndx-bundle-clis-write-"));
    const originals = readEntries(modules);
    const blocker = `${cli(modules, "hench")}.bundle-tmp`;
    mkdirSync(blocker);
    await expect(bundleClis(modules, { esbuild: fakeEsbuild(), log: quiet })).rejects.toThrow(/EEXIST|EISDIR/);
    expect(readEntries(modules)).toEqual(originals);
    for (const name of BUNDLED_CLIS) expect(existsSync(chunkDir(modules, name))).toBe(false);
    expect(existsSync(blocker), "a path the script did not create is kept").toBe(true);

    rmSync(blocker, { recursive: true, ...RM_RETRY });
    await bundleClis(modules, { esbuild: fakeEsbuild(), log: quiet });
    expect(readEntries(modules)).toEqual(["\n", "\n"]);
    for (const name of BUNDLED_CLIS) expect(readdirSync(chunkDir(modules, name))).toEqual(["chunk.js"]);
  });

  it("restores the other package when one cannot be restored, and reports both errors", async () => {
    const modules = fakeInstall(temp("ndx-bundle-clis-restore-"));
    const [rexOriginal] = readEntries(modules);
    // hench is undone first; its bundle blocks its own restoration, then fails to start.
    const hench = [
      'import { mkdirSync } from "node:fs";',
      'import { fileURLToPath } from "node:url";',
      'mkdirSync(fileURLToPath(import.meta.url) + ".bundle-tmp");',
      'throw new Error("boom");',
    ].join("\n");
    writeFileSync(join(modules, "@n-dx", "hench", "package.json"), '{"type":"module"}\n');
    const err = await bundleClis(modules, { esbuild: fakeEsbuild({ hench }), log: quiet }).then(
      () => { throw new Error("bundling should have failed"); },
      (e) => e,
    );
    expect(readFileSync(cli(modules, "rex"), "utf8")).toBe(rexOriginal);
    expect(existsSync(chunkDir(modules, "rex"))).toBe(false);
    expect(err.message).toMatch(/^the @n-dx\/hench bundle does not start .*boom.*cleanup also failed: .*bundle-tmp/);
    expect(err).toBeInstanceOf(AggregateError);
    expect(err.cause.message).toMatch(/does not start/);
    expect(err.errors).toEqual([err.cause, expect.objectContaining({ code: expect.stringMatching(/EEXIST|EISDIR/) })]);
  });
});
