/**
 * scripts/bundle-clis.mjs: the rex and hench CLIs bundled into an installed
 * node_modules, as scripts/build-exe.mjs does to its staged install.
 *
 * The install here is a copy of the built packages (package.json + dist) with
 * their third-party dependencies linked from the workspace, so a bundle is
 * checked against the same CLIs unbundled.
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
import { fileURLToPath } from "node:url";
import { spawnSyncCli } from "../../packages/core/win-spawn.js";
import { BUNDLED_CLIS, CHUNK_DIR, bundleClis, esbuildOptions, loadEsbuild } from "../../scripts/bundle-clis.mjs";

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
    const deps = JSON.parse(readFileSync(join(src, "package.json"), "utf8")).dependencies ?? {};
    for (const dep of Object.keys(deps)) {
      if (dep.startsWith("@n-dx/") || existsSync(join(modules, dep))) continue;
      mkdirSync(dirname(join(modules, dep)), { recursive: true });
      symlinkSync(realpathSync(join(src, "node_modules", dep)), join(modules, dep), "junction");
    }
  }
  return modules;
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
    if (base) rmSync(base, { recursive: true, force: true });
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

describe("bundleClis refusals and failures", () => {
  let base;
  afterAll(() => {
    if (base) rmSync(base, { recursive: true, force: true });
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

  it("refuses an install that resolves into the checkout's packages/", async () => {
    base = mkdtempSync(join(tmpdir(), "ndx-bundle-clis-refuse-"));
    const modules = join(base, "node_modules");
    mkdirSync(join(modules, "@n-dx"), { recursive: true });
    for (const name of BUNDLED_CLIS) symlinkSync(join(ROOT, "packages", name), join(modules, "@n-dx", name), "junction");
    const esbuild = { build: () => { throw new Error("must not build"); } };
    await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(/refusing to bundle into the checkout/);
  });

  it("installs nothing when one bundle cannot be made", async () => {
    base = mkdtempSync(join(tmpdir(), "ndx-bundle-clis-fail-"));
    const modules = fakeInstall(base);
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
    base = mkdtempSync(join(tmpdir(), "ndx-bundle-clis-smoke-"));
    const modules = fakeInstall(base);
    const originals = BUNDLED_CLIS.map((name) => readFileSync(cli(modules, name), "utf8"));
    const esbuild = {
      build: async (opts) => {
        mkdirSync(join(opts.outdir, "cli"), { recursive: true });
        mkdirSync(join(opts.outdir, CHUNK_DIR), { recursive: true });
        const broken = opts.entryPoints[0].in.includes(`${sep}hench${sep}`);
        writeFileSync(join(opts.outdir, "cli", "index.js"), broken ? 'throw new Error("boom");\n' : "\n");
      },
    };
    await expect(bundleClis(modules, { esbuild, log: quiet })).rejects.toThrow(/the @n-dx\/hench bundle does not start .*boom/);
    BUNDLED_CLIS.forEach((name, i) => {
      expect(readFileSync(cli(modules, name), "utf8")).toBe(originals[i]);
      expect(existsSync(join(modules, "@n-dx", name, "dist", CHUNK_DIR))).toBe(false);
    });
  });
});
