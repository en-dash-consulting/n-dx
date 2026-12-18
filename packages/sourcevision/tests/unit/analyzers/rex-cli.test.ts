import { afterEach, describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  execRexCli,
  resolveRexCli,
  RexCliNotFoundError,
  REX_CLI_MISSING_MESSAGE,
} from "../../../src/analyzers/rex-cli.js";

const REX_ENTRY = join("dist", "cli", "index.js");

describe("resolveRexCli with injected lookups", () => {
  // No file is read and nothing is resolved for real. Every fake path is
  // absolute with the current drive on Windows (`resolve`, not `join`), as the
  // paths the code derives from MODULE_URL through pathToFileURL are; a
  // drive-less path could never match there, so a test expecting null would
  // pass whatever the lookup did.
  const ROOT = resolve("/", "install", "node_modules", "@n-dx");
  const OWN = join(ROOT, "sourcevision");
  const MODULE_URL = pathToFileURL(join(OWN, "dist", "analyzers", "rex-cli.js")).href;
  const SIBLING = join(ROOT, "rex", REX_ENTRY);

  function lookup(existing: string[], extra: Parameters<typeof resolveRexCli>[0] = {}) {
    return resolveRexCli({
      moduleUrl: MODULE_URL,
      env: {},
      exists: (path) => existing.includes(path),
      realpath: (path) => path,
      resolveFrom: () => null,
      packageRootFrom: () => null,
      ...extra,
    });
  }

  it("prefers the rex beside this package", () => {
    expect(lookup([SIBLING])).toBe(SIBLING);
  });

  it("does not resolve @n-dx/rex from this package", () => {
    const hoisted = resolve("/", "hoisted", "rex", REX_ENTRY);
    const asked: string[] = [];
    const result = lookup([hoisted], {
      resolveFrom: (from, specifier) => {
        asked.push(from);
        return specifier.startsWith("@n-dx/rex/") ? hoisted : null;
      },
    });
    expect(result).toBeNull();
    expect(asked).toEqual([]);
  });

  it("uses the rex of a launcher that would load this sourcevision", () => {
    const ndxCli = resolve("/", "store", "@n-dx", "core", "cli.js");
    const coreRex = resolve("/", "store", "@n-dx", "rex", REX_ENTRY);
    const result = lookup([ndxCli, coreRex], {
      env: { NDX_CLI_PATH: ndxCli },
      packageRootFrom: () => OWN,
    });
    expect(result).toBe(coreRex);
  });

  it("prefers the launcher's resolved rex over the rex beside this package", () => {
    const ndxCli = resolve("/", "install", "node_modules", "@n-dx", "core", "cli.js");
    const nested = resolve("/", "install", "node_modules", "@n-dx", "core", "node_modules", "@n-dx", "rex", REX_ENTRY);
    const result = lookup([ndxCli, SIBLING, nested], {
      env: { NDX_CLI_PATH: ndxCli },
      packageRootFrom: () => OWN,
      resolveFrom: (from, specifier) => (from === ndxCli && specifier.startsWith("@n-dx/rex/") ? nested : null),
    });
    expect(result).toBe(nested);
  });

  it("reads N_DX_CLI_PATH when NDX_CLI_PATH is unset", () => {
    const ndxCli = resolve("/", "store", "@n-dx", "core", "cli.js");
    const coreRex = resolve("/", "store", "@n-dx", "rex", REX_ENTRY);
    const result = lookup([ndxCli, coreRex], {
      env: { N_DX_CLI_PATH: ndxCli },
      packageRootFrom: () => OWN,
    });
    expect(result).toBe(coreRex);
  });

  it("ignores a launcher that resolves another sourcevision", () => {
    const ndxCli = resolve("/", "other", "@n-dx", "core", "cli.js");
    const otherRex = resolve("/", "other", "@n-dx", "rex", REX_ENTRY);
    const result = lookup([ndxCli, otherRex], {
      env: { NDX_CLI_PATH: ndxCli },
      packageRootFrom: () => resolve("/", "other", "@n-dx", "sourcevision"),
    });
    expect(result).toBeNull();
  });

  it("falls through a foreign NDX_CLI_PATH to a valid N_DX_CLI_PATH", () => {
    const foreignCli = resolve("/", "other", "@n-dx", "core", "cli.js");
    const foreignRex = resolve("/", "other", "@n-dx", "rex", REX_ENTRY);
    const ownCli = resolve("/", "store", "@n-dx", "core", "cli.js");
    const ownRex = resolve("/", "store", "@n-dx", "rex", REX_ENTRY);
    const result = lookup([foreignCli, foreignRex, ownCli, ownRex], {
      env: { NDX_CLI_PATH: foreignCli, N_DX_CLI_PATH: ownCli },
      packageRootFrom: (from) =>
        from === ownCli ? OWN : resolve("/", "other", "@n-dx", "sourcevision"),
    });
    expect(result).toBe(ownRex);
  });

  describe("launcher roots that differ only in drive-letter case", () => {
    const ndxCli = resolve("/", "store", "@n-dx", "core", "cli.js");
    const coreRex = resolve("/", "store", "@n-dx", "rex", REX_ENTRY);
    // realpath keeps each input's drive-letter case on Windows: the launcher's
    // resolution reached `c:`, this package's own root is `C:`.
    const realpath = (path: string) =>
      path === ndxCli ? path : path === "reached" ? "c:\\install\\sv" : "C:\\install\\sv";

    function resolveOn(platform: NodeJS.Platform) {
      return lookup([ndxCli, coreRex], {
        env: { NDX_CLI_PATH: ndxCli },
        realpath,
        packageRootFrom: () => "reached",
        platform,
      });
    }

    it("match on win32", () => {
      expect(resolveOn("win32")).toBe(coreRex);
    });

    it("are compared exactly elsewhere", () => {
      expect(resolveOn("linux")).toBeNull();
      expect(resolveOn("darwin")).toBeNull();
    });
  });

  it("returns null rather than anything on PATH when this install has no rex", () => {
    const decoyBin = resolve("/", "decoy", "bin");
    // The decoy rex exists, so a lookup that searched PATH would return it.
    const decoys = [join(decoyBin, "rex"), join(decoyBin, "rex.cmd"), join(decoyBin, "rex.js")];
    expect(lookup(decoys, { env: { PATH: decoyBin } })).toBeNull();
  });
});

describe("resolveRexCli against installs on disk", () => {
  let dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    dirs = [];
  });

  function tempRoot(): string {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "sv-rex-cli-")));
    dirs.push(dir);
    return dir;
  }

  function writeFile(path: string, content: string): string {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  }

  /** A package root holding a package.json named `name`. */
  function pkg(root: string, name: string): string {
    writeFile(join(root, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
    return root;
  }

  function link(target: string, path: string): void {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
  }

  /** The URL rex-cli.ts would have inside the sourcevision at `root`. */
  function moduleUrlIn(root: string): string {
    return pathToFileURL(join(root, "dist", "analyzers", "rex-cli.js")).href;
  }

  it("does not use a foreign launcher's rex, and reports the missing rex", () => {
    const root = tempRoot();
    // This sourcevision, alone: no rex beside it.
    const own = pkg(join(root, "own", "node_modules", "@n-dx", "sourcevision"), "@n-dx/sourcevision");
    // Another install, complete and working: its ndx loads its own sourcevision.
    const foreign = join(root, "foreign", "node_modules", "@n-dx");
    pkg(join(foreign, "sourcevision"), "@n-dx/sourcevision");
    pkg(join(foreign, "rex"), "@n-dx/rex");
    writeFile(join(foreign, "rex", REX_ENTRY), "process.stdout.write('{\"items\":[]}');\n");
    const ndxCli = writeFile(join(pkg(join(foreign, "core"), "@n-dx/core"), "cli.js"), "");

    const lookup = { moduleUrl: moduleUrlIn(own), env: { NDX_CLI_PATH: ndxCli } };

    expect(resolveRexCli(lookup)).toBeNull();
    expect(() => execRexCli(["tree"], {}, lookup)).toThrow(RexCliNotFoundError);
    expect(() => execRexCli(["tree"], {}, lookup)).toThrow(REX_CLI_MISSING_MESSAGE);
  });

  it("uses the rex of a pnpm-style launcher that resolves this sourcevision", () => {
    const root = tempRoot();
    const store = join(root, "node_modules", ".pnpm");
    // Each package in its own store directory, its dependencies linked beside it.
    const sv = pkg(join(store, "@n-dx+sourcevision@1.0.0", "node_modules", "@n-dx", "sourcevision"), "@n-dx/sourcevision");
    const rex = pkg(join(store, "@n-dx+rex@1.0.0", "node_modules", "@n-dx", "rex"), "@n-dx/rex");
    const rexCli = writeFile(join(rex, REX_ENTRY), "");
    const coreDeps = join(store, "@n-dx+core@1.0.0", "node_modules", "@n-dx");
    const core = pkg(join(coreDeps, "core"), "@n-dx/core");
    writeFile(join(core, "cli.js"), "");
    link(sv, join(coreDeps, "sourcevision"));
    link(rex, join(coreDeps, "rex"));
    // The project links only core; NDX_CLI_PATH may name it through that link.
    link(core, join(root, "node_modules", "@n-dx", "core"));

    const resolved = resolveRexCli({
      moduleUrl: moduleUrlIn(sv),
      env: { NDX_CLI_PATH: join(root, "node_modules", "@n-dx", "core", "cli.js") },
    });

    expect(resolved && realpathSync(resolved)).toBe(rexCli);
  });

  /** A rex package whose exports reach its CLI, as the published one's do. */
  function rexPkg(root: string, version: string): string {
    writeFile(
      join(root, "package.json"),
      JSON.stringify({ name: "@n-dx/rex", version, exports: { "./dist/*": "./dist/*" } }),
    );
    return writeFile(join(root, REX_ENTRY), "");
  }

  it("uses core's nested rex over a project's hoisted rex of another version in an npm install", () => {
    const root = tempRoot();
    const hoisted = join(root, "node_modules", "@n-dx");
    // The project depends on @n-dx/rex 0.9.0 directly, so npm hoists it;
    // core's own 1.0.1 cannot sit beside it and is nested under core.
    const sv = pkg(join(hoisted, "sourcevision"), "@n-dx/sourcevision");
    const hoistedRexCli = rexPkg(join(hoisted, "rex"), "0.9.0");
    const core = pkg(join(hoisted, "core"), "@n-dx/core");
    const ndxCli = writeFile(join(core, "cli.js"), "");
    const coreRexCli = rexPkg(join(core, "node_modules", "@n-dx", "rex"), "1.0.1");

    const withLauncher = resolveRexCli({ moduleUrl: moduleUrlIn(sv), env: { NDX_CLI_PATH: ndxCli } });
    expect(withLauncher && realpathSync(withLauncher)).toBe(coreRexCli);

    // Without a launcher, a standalone sv still uses the rex beside it.
    expect(resolveRexCli({ moduleUrl: moduleUrlIn(sv), env: {} })).toBe(hoistedRexCli);
  });
});
