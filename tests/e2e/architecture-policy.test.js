/**
 * Architecture policy tests — automated detection for direct process
 * execution imports that bypass the foundation layer abstraction.
 *
 * The foundation layer (@n-dx/llm-client/exec.ts) provides exec(),
 * spawnTool(), and spawnManaged() so domain packages never need to
 * import from node:child_process directly.
 *
 * @see tests/e2e/domain-isolation.test.js — cross-package gateway enforcement
 * @see packages/web/tests/integration/boundary-check.test.ts — intra-package server/viewer boundary
 * @see tests/e2e/layout-literal-policy.test.js — no literal `.rex/`, `.hench/`,
 *   `.sourcevision/` or `.n-dx*` path outside the layout resolver. It lives in
 *   its own file rather than here because the `.n-dx*` half was a ratchet
 *   against a standing inventory until that sweep landed; both halves are now
 *   one wall, and the inventory is prose.
 *
 * These test files together enforce the full architectural guardrail suite.
 * Changes to one should be reviewed against the others for consistency.
 *
 * Allowed exceptions:
 *   1. @n-dx/llm-client/src/exec.ts — the abstraction itself
 *   2. @n-dx/llm-client/src/cli-provider.ts — Claude CLI streaming (needs raw spawn for event parsing)
 *   3. @n-dx/llm-client/src/codex-cli-provider.ts — Codex CLI streaming (same reason)
 *   4. packages/hench/src/agent/lifecycle/cli-loop.ts — Claude CLI streaming (same reason)
 *   5. Orchestration-layer files (cli.js, ci.js, web.js) — spawn CLIs directly per four-tier architecture
 *   6. Test files — may use execFileSync/spawnSync for test harness
 *   7. Build scripts, config files, dist/ output
 */

import { describe, it, expect } from "vitest";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { checkArchitecturePolicy, checkRestrictedImports, isNdxMonorepo } from "../../packages/core/ci.js";
import { loadZoneTypeOverrides, zoneType } from "../helpers/zone-type.js";

const ROOT = join(import.meta.dirname, "../..");

/**
 * The child_process policy — allowlist plus excluded directories — shared with
 * `packages/core/ci.js` (the `ndx ci` architecture-policy step). One file, so
 * the two enforcement points cannot keep separate lists that drift apart.
 */
const CHILD_PROCESS_POLICY = JSON.parse(
  readFileSync(join(ROOT, "packages/core/child-process-allowlist.json"), "utf-8"),
);

/** Files that are allowed to import from node:child_process directly. */
const ALLOWED = new Set(CHILD_PROCESS_POLICY.allowed.map((e) => e.path));

/** Directories to skip entirely. */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".git",
  ".hench",
  ".rex",
  ".sourcevision",
  // Gitignored, developer-local tooling scratch space (worktrees created by
  // agent sessions, etc.) — never part of the committed source tree this
  // policy audits. Without this, a stray worktree checkout on someone's
  // machine re-surfaces every allowlisted file under a `.claude/worktrees/
  // <name>/` prefix the ALLOWED list doesn't recognize, and reports it as
  // a violation of a rule the real, committed file already satisfies.
  ".claude",
  // Same category: `.local_testing/` is gitignored scratch space for local
  // harness runs (`.gitignore` un-ignores only README.md, the Dockerfiles,
  // docker-compose.yml, run-gauntlet.*, test-base-commands.sh and
  // .dockerignore — none of which `walk()` collects, since it only takes
  // .ts/.js/.mjs). A throwaway fixture project left behind in there was
  // failing this policy on setup scripts that are not committed source.
  ".local_testing",
]);

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (/\.(ts|js|mjs)$/.test(entry) && !entry.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Intra-package layer-direction rules.
 *
 * Domain-layer files (src/core/, src/analyze/, src/schema/, etc.) must not
 * import from CLI-layer files (src/cli/). This prevents tight coupling
 * between business logic and CLI presentation concerns.
 *
 * Known violations are listed in KNOWN_VIOLATIONS and tracked for
 * resolution — the test ensures no NEW violations are introduced.
 */
const INTRA_PACKAGE_RULES = [
  {
    name: "rex",
    packageDir: "packages/rex/src",
    domainDirs: ["core", "analyze", "schema", "store"],
    cliDir: "cli",
  },
  {
    name: "sourcevision",
    packageDir: "packages/sourcevision/src",
    domainDirs: ["analyzers", "schema", "util"],
    cliDir: "cli",
  },
  {
    name: "hench",
    packageDir: "packages/hench/src",
    domainDirs: ["agent", "prd", "tools", "process"],
    cliDir: "cli",
  },
];

/**
 * Known pre-existing violations that are tracked for future resolution.
 * These are grandfathered in to avoid blocking other work, but new
 * violations of the same pattern will fail the test.
 */
const KNOWN_VIOLATIONS = new Set([
  // rex domain → cli imports (tracked for resolution)
  "packages/rex/src/analyze/guided.ts",
  // sourcevision domain → cli imports (tracked for resolution)
  "packages/sourcevision/src/analyzers/classify.ts",
  "packages/sourcevision/src/analyzers/enrich-batch.ts",
  "packages/sourcevision/src/analyzers/enrich-per-zone.ts",
]);

describe("architecture policy: intra-package layering", () => {
  for (const rule of INTRA_PACKAGE_RULES) {
    it(`${rule.name}: domain files must not import from cli/ (except known violations)`, () => {
      const violations = [];

      for (const domainDir of rule.domainDirs) {
        const fullDir = join(ROOT, rule.packageDir, domainDir);
        if (!existsSync(fullDir)) continue;

        const files = walk(fullDir);
        for (const file of files) {
          const rel = relative(ROOT, file).replace(/\\/g, "/");
          const content = readFileSync(file, "utf-8");

          // Check for imports from the cli/ directory (relative paths)
          const cliImportPattern = /from\s+["']\.\.\/cli\//;
          if (cliImportPattern.test(content) && !KNOWN_VIOLATIONS.has(rel)) {
            violations.push(rel);
          }
        }
      }

      if (violations.length > 0) {
        expect.fail(
          [
            `Domain-layer files in ${rule.name} import from cli/ subdirectories.`,
            "Domain logic should not depend on CLI presentation concerns.",
            "",
            "Violations:",
            ...violations.map((v) => `  - ${v}`),
            "",
            "To fix: move the shared utility out of cli/ into core/ or a shared module,",
            "or restructure the import to avoid the dependency.",
          ].join("\n"),
        );
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Orchestration-tier spawn-only enforcement
// ---------------------------------------------------------------------------

/**
 * Orchestration-tier files (cli.js, web.js, ci.js) must not contain
 * runtime imports from package internals. They should only spawn CLIs
 * as child processes. config.js is the documented exception.
 *
 * Peer orchestration imports (cli.js importing from web.js, etc.) are
 * allowed — they are all at the same tier level.
 */
const ORCHESTRATION_FILES = ["packages/core/cli.js", "packages/core/web.js", "packages/core/ci.js"];

/**
 * Files at the orchestration tier that are allowed to be imported by
 * other orchestration files (peer imports within the same tier).
 */
const ORCHESTRATION_PEERS = new Set([
  "packages/core/cli-brand.js",
  "packages/core/config.js",
  "packages/core/web.js",
  "packages/core/ci.js",
  "packages/core/help.js",
  "packages/core/refresh-plan.js",
  "packages/core/refresh-artifacts.js",
  "packages/core/refresh-validate.js",
  "packages/core/claude-integration.js",
]);

/**
 * Pattern that matches import statements pulling from package directories.
 * Captures: import/export … from "packages/…" or "./packages/…"
 * Also catches: from "@n-dx/rex", from "@n-dx/sourcevision", from "@n-dx/hench",
 * from "@n-dx/llm-client", from "@n-dx/web"
 */
const PACKAGE_IMPORT_PATTERN =
  /(?:import|export)\s+.*\s+from\s+["'](?:\.\/)?packages\//;
const DIRECT_PKG_IMPORT_PATTERN =
  /(?:import|export)\s+.*\s+from\s+["']@n-dx\//;

describe("architecture policy: orchestration spawn-only rule", () => {
  for (const file of ORCHESTRATION_FILES) {
    it(`${file} does not import from package internals`, () => {
      const fullPath = join(ROOT, file);
      // Committed source: absence means the declaration above is stale.
      expect(existsSync(fullPath), `${file} is declared here but does not exist`).toBe(true);

      const content = readFileSync(fullPath, "utf-8");
      const violations = [];

      for (const [lineNum, line] of content.split("\n").entries()) {
        // Skip comments
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

        if (PACKAGE_IMPORT_PATTERN.test(line)) {
          violations.push(`  line ${lineNum + 1}: ${trimmed}`);
        }
        if (DIRECT_PKG_IMPORT_PATTERN.test(line)) {
          violations.push(`  line ${lineNum + 1}: ${trimmed}`);
        }
      }

      if (violations.length > 0) {
        expect.fail(
          [
            `${file} contains runtime imports from package internals.`,
            "Orchestration-tier scripts must spawn CLIs, not import libraries.",
            "See CLAUDE.md 'Tier boundary crossing' for the decision rule.",
            "",
            "Violations:",
            ...violations,
            "",
            "To fix: use spawn() to invoke the package's CLI instead,",
            "or move the logic to a peer orchestration module.",
          ].join("\n"),
        );
      }
    });
  }
});

/**
 * Extensions are spawned, never imported (docs/architecture/extensions.md):
 * n-dx reads an extension's `package.json` and runs its `bin` as a child
 * process. Two holes would break that: an extension module that loads code at
 * run time, and an `import()` or `require` by computed specifier anywhere in
 * core, which could be pointed at a discovered package.
 */
describe("architecture policy: orchestration never imports extension code", () => {
  const CORE = "packages/core";
  /** Core modules allowed an `import()` whose specifier is computed, with why. */
  const COMPUTED_IMPORTS = new Map([
    ["packages/core/export.js", "rex's public API from the installed @n-dx/rex (pathToFileURL of a resolved path)"],
  ]);
  /** An `import(` not followed by a plain string literal and its closing paren. */
  const COMPUTED_IMPORT = /\bimport\s*\(\s*(?!["'][^"'`$]*["']\s*\))/;
  /** Core modules allowed a require whose specifier is computed, with why. */
  const COMPUTED_REQUIRES = new Map();
  /** A call's opening paren not followed by a plain string literal and its closing paren. */
  const NON_LITERAL_CALL = String.raw`\s*\(\s*(?!["'][^"'\`$]*["']\s*\))`;

  const escapeName = (n) => n.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

  /**
   * Whether `text` loads a module by computed specifier through `require`: a
   * bare `require(…)`, a `createRequire(…)` result called directly or through
   * any name it reaches by declaration, assignment or alias (also via `.call`
   * / `.apply`), or `Module._load(…)` with any argument. `.resolve()` only
   * locates a file and runs nothing, so it does not count.
   */
  function hasComputedRequire(text) {
    if (/\b_load\s*\(/.test(text)) return true;
    const names = new Set(["require"]);
    for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?!=)\s*(?:[\w$]+\.)?createRequire\s*\(/g)) {
      names.add(m[1]);
    }
    // Aliases: `const load = _require;`, followed until no new name appears.
    for (let size = 0; size !== names.size; ) {
      size = names.size;
      const known = [...names].map(escapeName).join("|");
      const alias = new RegExp(String.raw`(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?!=)\s*(?:${known})(?![\w$])(?!\s*[.(\[])`, "g");
      for (const m of text.matchAll(alias)) names.add(m[1]);
    }
    const callee = [...names].map(escapeName).join("|");
    return [
      new RegExp(String.raw`(?<![\w$.])(?:${callee})(?:\s*\.\s*(?:call|apply))?` + NON_LITERAL_CALL),
      new RegExp(String.raw`\bcreateRequire\s*\([^()]*(?:\([^()]*\)[^()]*)*\)` + NON_LITERAL_CALL),
    ].some((pattern) => pattern.test(text));
  }

  /** A file core can run as a module. */
  const MODULE_FILE = /\.[cm]?js$/;

  /** Core's own modules: its top-level .js, .mjs and .cjs files and bin/. */
  function coreModules() {
    return [CORE, `${CORE}/bin`].flatMap((dir) =>
      readdirSync(join(ROOT, dir)).filter((f) => MODULE_FILE.test(f)).map((f) => `${dir}/${f}`),
    );
  }

  it("scans every module extension core can run", () => {
    expect(["a.js", "a.mjs", "a.cjs"].filter((f) => !MODULE_FILE.test(f))).toEqual([]);
    expect(["a.json", "a.d.ts", "a.js.map"].filter((f) => MODULE_FILE.test(f))).toEqual([]);
  });

  /** `rel`'s text with comment lines dropped, so JSDoc `import("…")` types do not count. */
  function code(rel) {
    return readFileSync(join(ROOT, rel), "utf-8")
      .split("\n")
      .filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
      .join("\n");
  }

  const extensionModules = () => coreModules().filter((rel) => /\/extensions?-[a-z-]+\.[cm]?js$/.test(rel));

  it("sees the extension modules", () => {
    expect(extensionModules()).toEqual(expect.arrayContaining([
      `${CORE}/extension-discovery.js`,
      `${CORE}/extension-dispatch.js`,
      `${CORE}/extension-env.js`,
      `${CORE}/extension-manifest.js`,
      `${CORE}/extension-state.js`,
      `${CORE}/extensions-command.js`,
    ]));
  });

  it("extension modules import only node builtins and core peers, and load no code at run time", () => {
    const violations = [];
    for (const rel of extensionModules()) {
      const text = code(rel);
      for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s+)["']([^"']+)["']/g)) {
        const builtin = m[1].startsWith("node:") || builtinModules.includes(m[1]);
        if (!builtin && !m[1].startsWith("./")) violations.push(`${rel}: imports ${m[1]}`);
      }
      for (const [pattern, what] of [
        [/\bimport\s*\(/, "dynamic import()"],
        [/\brequire\s*\(|\bcreateRequire\b/, "require"],
        [/\bnew\s+Function\b|["']node:vm["']/, "code evaluation"],
      ]) {
        if (pattern.test(text)) violations.push(`${rel}: ${what}`);
      }
    }
    expect(violations, "an extension module that loads code could load an extension's; spawn it instead").toEqual([]);
  });

  it("core imports by computed specifier only where documented", () => {
    const violations = coreModules()
      .filter((rel) => COMPUTED_IMPORT.test(code(rel)))
      .filter((rel) => !COMPUTED_IMPORTS.has(rel));
    expect(violations, "a computed import() in core could load a discovered package").toEqual([]);
  });

  it("export.js loads rex's public module and no other package's", () => {
    // The exemption covers rex alone (see COMPUTED_IMPORTS). The orchestration
    // tier reaches every other package by spawning its CLI — export pre-renders
    // sourcevision's needs-work set with `sourcevision needs-work --json`.
    const loaded = [...code("packages/core/export.js").matchAll(
      /resolvePackagePath\(\s*"[^"]+",\s*"([^"]+)",\s*"dist\/public\.js"\s*\)/g,
    )].map((m) => m[1]);
    expect(loaded, "spawn the package's CLI instead of importing its public module").toEqual(["@n-dx/rex"]);
  });

  it("COMPUTED_IMPORTS has no stale entries", () => {
    for (const rel of COMPUTED_IMPORTS.keys()) {
      expect(existsSync(join(ROOT, rel)), `${rel} no longer exists`).toBe(true);
      expect(COMPUTED_IMPORT.test(code(rel)), `${rel} no longer has a computed import()`).toBe(true);
    }
  });

  it("core requires by computed specifier only where documented", () => {
    const violations = coreModules()
      .filter((rel) => hasComputedRequire(code(rel)))
      .filter((rel) => !COMPUTED_REQUIRES.has(rel));
    expect(violations, "a computed require in core could load a discovered package").toEqual([]);
  });

  it("COMPUTED_REQUIRES has no stale entries", () => {
    for (const rel of COMPUTED_REQUIRES.keys()) {
      expect(existsSync(join(ROOT, rel)), `${rel} no longer exists`).toBe(true);
      expect(hasComputedRequire(code(rel)), `${rel} no longer has a computed require`).toBe(true);
    }
  });

  it("the computed-require check sees every way core can call require", () => {
    const flagged = [
      'const _require = createRequire(import.meta.url);\n_require(resolution.bin);',
      'const r = module.createRequire(import.meta.url);\nr(path);',
      'const _require = createRequire(import.meta.url);\n_require.call(null, "x");',
      "createRequire(import.meta.url)(spec);",
      "createRequire(pathToFileURL(dir))(spec);",
      "require(name);",
      "require(`./${name}`);",
      "let r;\nr = createRequire(import.meta.url);\nr(bin);",
      "const _require = createRequire(import.meta.url);\nconst load = _require;\nload(bin);",
      "const _require = createRequire(import.meta.url);\nconst a = _require;\nlet b;\nb = a;\nb.apply(null, [bin]);",
      'import Module from "module";\nModule._load(bin);',
      'import Module from "module";\nModule._load("./x.js");',
    ];
    const allowed = [
      'const _require = createRequire(import.meta.url);\n_require.resolve(npmName + "/package.json");',
      'const _require = createRequire(import.meta.url);\n_require("./x.json");',
      'const _require = createRequire(import.meta.url);\nconst where = _require.resolve;\nwhere(bin);',
      "const _require = createRequire(import.meta.url);\nif (x == _require) f(bin);",
      'require("node:fs");',
      "foo.require(name);",
      "my_require(name);",
    ];
    expect(flagged.filter((text) => !hasComputedRequire(text))).toEqual([]);
    expect(allowed.filter((text) => hasComputedRequire(text))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// CLAUDE.md policy coverage cross-reference
// ---------------------------------------------------------------------------

/**
 * Validates that every tier boundary rule documented in CLAUDE.md has a
 * corresponding enforcement test in this file or domain-isolation.test.js.
 *
 * This closes the gap where a new rule could be added to CLAUDE.md but
 * never make it into the test suite — leaving the rule as
 * documentation-only with no enforcement path.
 *
 * Each expected policy maps to the test file + describe block that
 * enforces it. If you add a new tier boundary rule to CLAUDE.md,
 * add an entry here and write the corresponding test.
 */
const DOCUMENTED_POLICIES = [
  {
    rule: "Domain packages must not import from execution or orchestration layers",
    enforcedBy: "domain-isolation.test.js → architecture policy: domain layer isolation",
  },
  {
    rule: "Rex and sourcevision must never import each other",
    enforcedBy: "domain-isolation.test.js → architecture policy: domain layer isolation",
  },
  {
    rule: "Orchestration-tier scripts must spawn CLIs, not import libraries",
    enforcedBy: "architecture-policy.test.js → architecture policy: orchestration spawn-only rule",
  },
  {
    rule: "Extensions are spawned, never imported: extension modules load no code, and core imports by computed specifier only where documented",
    enforcedBy: "architecture-policy.test.js → architecture policy: orchestration never imports extension code",
  },
  {
    rule: "Cross-package runtime imports must flow through gateway modules",
    enforcedBy: "domain-isolation.test.js → architecture policy: gateway enforcement",
  },
  {
    rule: "Gateway files must contain only re-exports (no logic)",
    enforcedBy: "domain-isolation.test.js → architecture policy: gateway enforcement",
  },
  {
    rule: "Type imports must also flow through gateways (prevent promotion erosion)",
    enforcedBy: "domain-isolation.test.js → architecture policy: gateway enforcement",
  },
  {
    rule: "Foundation tier (@n-dx/llm-client) must not import from upper tiers",
    enforcedBy: "domain-isolation.test.js → architecture policy: foundation tier boundary",
  },
  {
    rule: "Orchestration scripts must not import @n-dx/llm-client",
    enforcedBy: "domain-isolation.test.js → architecture policy: foundation tier boundary",
  },
  {
    rule: "Foundation tier (@n-dx/lang-kit) imports no @n-dx package and declares no dependencies",
    enforcedBy: "architecture-policy.test.js → architecture policy: foundation tier boundary (@n-dx/lang-kit)",
  },
  {
    rule: "Pack tier: @n-dx/lang-runtime imports only @n-dx/lang-kit; each @n-dx/lang-* pack imports only @n-dx/lang-kit and @n-dx/lang-runtime",
    enforcedBy: "architecture-policy.test.js → architecture policy: pack tier boundary (@n-dx/lang-runtime and packs)",
  },
  {
    rule: "Packs are loaded, never imported: no static import of @n-dx/lang-runtime, a pack or web-tree-sitter outside packages/lang-*; dynamic pack imports only in sourcevision's pack loader; web-tree-sitter is a dependency of @n-dx/lang-runtime only",
    enforcedBy: "architecture-policy.test.js → architecture policy: packs are loaded, never imported",
  },
  {
    rule: "Domain-layer files must not import from CLI layer (intra-package layering)",
    enforcedBy: "architecture-policy.test.js → architecture policy: intra-package layering",
  },
  {
    rule: "Direct child_process imports forbidden outside allowed files",
    enforcedBy: "architecture-policy.test.js → architecture policy: process execution",
  },
  {
    rule: "No cycles in the zone-level import graph",
    enforcedBy: "architecture-policy.test.js → architecture policy: zone import cycle detection",
  },
  {
    rule: "config.js must only import from node: builtins (spawn-exempt exception)",
    enforcedBy: "domain-isolation.test.js → architecture policy: orchestration tier boundary",
  },
  {
    rule: "No source file may import from .rex/, .sourcevision/, or .hench/ directories",
    enforcedBy: "domain-isolation.test.js → data-layer contract",
  },
  {
    rule: "No import crosses the server/viewer boundary within the web package",
    enforcedBy: "boundary-check.test.ts → server/client boundary",
  },
  {
    rule: "Production zones must meet minimum cohesion threshold (0.5)",
    enforcedBy: "architecture-policy.test.js → architecture policy: zone cohesion gate",
  },
  {
    rule: "Boundary gateway files must not exceed export caps",
    enforcedBy: "architecture-policy.test.js → architecture policy: boundary file export caps",
  },
  {
    rule: "Web package internal zones must not form import cycles",
    enforcedBy: "architecture-policy.test.js → architecture policy: web package intra-zone cycle detection",
  },
  {
    rule: "Dynamic imports must not cross zone boundaries without documentation",
    enforcedBy: "architecture-policy.test.js → architecture policy: dynamic import audit",
  },
  {
    rule: "web-shared consumers must import through barrel index, not leaf files",
    enforcedBy: "boundary-check.test.ts → server/client boundary",
  },
  {
    rule: ".rex/prd.md is read and written only in the migration helper",
    enforcedBy: "architecture-policy.test.js → architecture policy: PRD storage invariant (prd.md migration-helper-only)",
  },
  {
    rule: "No CLI spawn site may use shell:true+args (DEP0190 pattern) — use win-spawn.js helpers instead",
    enforcedBy: "architecture-policy.test.js → architecture policy: DEP0190 spawn guard",
  },
];

/**
 * Foundation tier boundary: @n-dx/lang-kit holds pure language facts and the
 * pack contract. It sits beside @n-dx/llm-client at the bottom of the
 * hierarchy and is stricter still: it imports no @n-dx package at all and
 * depends on nothing beyond Node.
 */
describe("architecture policy: foundation tier boundary (@n-dx/lang-kit)", () => {
  const LANG_KIT = join(ROOT, "packages/lang-kit");
  // Static `from`/`import "…"`, dynamic `import("…")` and `require("…")`.
  const NDX_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']@n-dx\//;

  it("packages/lang-kit/src imports no @n-dx/* package", () => {
    const srcDir = join(LANG_KIT, "src");
    expect(existsSync(srcDir), "packages/lang-kit/src is missing").toBe(true);
    const violations = [];
    for (const file of walk(srcDir)) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      for (const [i, line] of readFileSync(file, "utf-8").split("\n").entries()) {
        if (NDX_IMPORT.test(line)) violations.push(`  ${rel}:${i + 1}: ${line.trim()}`);
      }
    }
    if (violations.length > 0) {
      expect.fail(
        [
          "@n-dx/lang-kit (foundation) must not import any @n-dx/* package.",
          "",
          "Violations:",
          ...violations,
        ].join("\n"),
      );
    }
  });

  it("packages/lang-kit/package.json declares no dependencies", () => {
    const pkg = JSON.parse(readFileSync(join(LANG_KIT, "package.json"), "utf-8"));
    expect(
      pkg.dependencies,
      "@n-dx/lang-kit depends on nothing beyond Node; use devDependencies for tooling.",
    ).toBeUndefined();
  });
});

/**
 * Pack tier boundary: the parser runtime and the language packs sit beside the
 * domain tier. The runtime builds on @n-dx/lang-kit alone; a pack builds on
 * lang-kit and the runtime, and never on another pack, so any pack can be left
 * out of an install. sourcevision loads packs at run time.
 */
describe("architecture policy: pack tier boundary (@n-dx/lang-runtime and packs)", () => {
  const NDX_IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'](@n-dx\/[a-z-]+)/g;
  const PACK_TIER = {
    "lang-runtime": ["@n-dx/lang-kit"],
    "lang-java": ["@n-dx/lang-kit", "@n-dx/lang-runtime"],
    "lang-go": ["@n-dx/lang-kit", "@n-dx/lang-runtime"],
    "lang-sql": ["@n-dx/lang-kit", "@n-dx/lang-runtime"],
    "lang-terraform": ["@n-dx/lang-kit", "@n-dx/lang-runtime"],
    "lang-python": ["@n-dx/lang-kit", "@n-dx/lang-runtime"],
    "lang-php": ["@n-dx/lang-kit", "@n-dx/lang-runtime"],
  };

  for (const [dir, allowed] of Object.entries(PACK_TIER)) {
    it(`packages/${dir}/src imports only ${allowed.join(" and ")} from n-dx`, () => {
      const srcDir = join(ROOT, "packages", dir, "src");
      expect(existsSync(srcDir), `packages/${dir}/src is missing`).toBe(true);
      const violations = [];
      for (const file of walk(srcDir)) {
        const rel = relative(ROOT, file).replace(/\\/g, "/");
        for (const [i, line] of readFileSync(file, "utf-8").split("\n").entries()) {
          for (const m of line.matchAll(NDX_IMPORT)) {
            if (!allowed.includes(m[1])) violations.push(`  ${rel}:${i + 1}: ${line.trim()}`);
          }
        }
      }
      if (violations.length > 0) {
        expect.fail([`@n-dx/${dir} may import only ${allowed.join(" and ")} from n-dx.`, "", "Violations:", ...violations].join("\n"));
      }
    });

    it(`packages/${dir}/package.json depends on no other @n-dx package`, () => {
      const pkg = JSON.parse(readFileSync(join(ROOT, "packages", dir, "package.json"), "utf-8"));
      const ndx = Object.keys(pkg.dependencies ?? {}).filter((name) => name.startsWith("@n-dx/"));
      expect(ndx.filter((name) => !allowed.includes(name)), `@n-dx/${dir} may depend only on ${allowed.join(" and ")}`).toEqual([]);
    });
  }
});

/**
 * Packs are loaded, never imported. Outside packages/lang-*, nothing imports
 * the parser runtime, a pack or web-tree-sitter statically, so an install
 * without packs never loads the parser. sourcevision reaches a pack only by a
 * dynamic `import()` in its pack loader, which finds the pack at run time and
 * degrades when it is missing. Scripts and tests may import a pack
 * dynamically (the corpus scripts measure the workspace packs).
 */
describe("architecture policy: packs are loaded, never imported", () => {
  /** Every package outside the pack tier, by directory under packages/. */
  const NON_PACK_PACKAGES = ["sourcevision", "rex", "hench", "web", "core", "llm-client", "lang-kit", "graview", "graview-face"];
  const LOADER = "packages/sourcevision/src/language/pack-loader.ts";
  // The runtime, any pack (every @n-dx/lang-* but lang-kit), or web-tree-sitter.
  const TARGET = String.raw`["'](@n-dx\/lang-(?!kit["'])[a-z-]+|web-tree-sitter)["']`;
  // `from "…"`, `import "…"` and `require("…")`; not `import("…")`.
  const STATIC = new RegExp(String.raw`(?:\bfrom\s*|\bimport\s+|\brequire\s*\(\s*)` + TARGET, "g");
  const DYNAMIC = new RegExp(String.raw`\bimport\s*\(\s*` + TARGET, "g");
  const SOURCE_SKIP = new Set([...SKIP_DIRS, "fixtures", "build", "coverage", "public"]);

  /** Source files under `dir`, test fixtures and build output excluded. */
  function sources(dir, files = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SOURCE_SKIP.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) sources(full, files);
      else if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) files.push(full);
    }
    return files;
  }

  /** Each `[file:line: text, specifier]` matching `pattern` in `files`, comment lines skipped. */
  function matches(files, pattern) {
    const found = [];
    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      for (const [i, line] of readFileSync(file, "utf-8").split("\n").entries()) {
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
        for (const m of line.matchAll(pattern)) found.push({ where: `${rel}:${i + 1}: ${trimmed}`, rel, specifier: m[1] });
      }
    }
    return found;
  }

  for (const dir of NON_PACK_PACKAGES) {
    it(`packages/${dir} imports no runtime, pack or web-tree-sitter statically`, () => {
      const pkgDir = join(ROOT, "packages", dir);
      expect(existsSync(pkgDir), `packages/${dir} is missing`).toBe(true);
      const violations = matches(sources(pkgDir), STATIC).map((m) => `  ${m.where}`);
      if (violations.length > 0) {
        expect.fail(
          [
            `@n-dx/${dir} must not import @n-dx/lang-runtime, a language pack or web-tree-sitter statically.`,
            "sourcevision loads packs at run time through src/language/pack-loader.ts; tests reach them",
            "through the loader (packages/sourcevision/tests/helpers/workspace-pack.ts).",
            "",
            "Violations:",
            ...violations,
          ].join("\n"),
        );
      }
    });

    it(`packages/${dir}/src imports a pack dynamically only from sourcevision's pack loader`, () => {
      const srcDir = join(ROOT, "packages", dir, "src");
      const files = existsSync(srcDir) ? sources(srcDir) : dir === "core" ? sources(join(ROOT, "packages", dir)) : [];
      const violations = matches(files, DYNAMIC)
        .filter((m) => m.rel !== LOADER || !/^@n-dx\/lang-/.test(m.specifier) || m.specifier === "@n-dx/lang-runtime")
        .map((m) => `  ${m.where}`);
      if (violations.length > 0) {
        expect.fail(
          [
            `Only ${LOADER} may import a language pack, and only dynamically; nothing imports the runtime or web-tree-sitter.`,
            "",
            "Violations:",
            ...violations,
          ].join("\n"),
        );
      }
    });
  }

  it("sourcevision's pack loader imports every pack it knows dynamically", () => {
    const found = matches([join(ROOT, LOADER)], DYNAMIC).map((m) => m.specifier);
    expect(found.length, `${LOADER} has no dynamic pack import`).toBeGreaterThan(0);
    expect(found.every((s) => s !== "@n-dx/lang-runtime" && s !== "web-tree-sitter")).toBe(true);
  });

  it("web-tree-sitter is a dependency of @n-dx/lang-runtime only", () => {
    const fields = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"];
    const dependents = readdirSync(join(ROOT, "packages"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(ROOT, "packages", e.name, "package.json")))
      .filter((e) => {
        const pkg = JSON.parse(readFileSync(join(ROOT, "packages", e.name, "package.json"), "utf-8"));
        return fields.some((field) => "web-tree-sitter" in (pkg[field] ?? {}));
      })
      .map((e) => e.name);
    expect(dependents).toEqual(["lang-runtime"]);
  });

  // sourcevision is a language-neutral engine; a call-graph lexer built into
  // it is an exception its AGENTS.md names, so the next language produces
  // pack `calls` facts rather than copying one.
  it("sourcevision's AGENTS.md names every built-in call-graph lexer as an exception", () => {
    const agents = readFileSync(join(ROOT, "packages/sourcevision/AGENTS.md"), "utf-8");
    const lexers = readdirSync(join(ROOT, "packages/sourcevision/src/analyzers")).filter((f) => /^[a-z]+-callgraph\.ts$/.test(f));
    expect(lexers.length, "no built-in call-graph lexer found: update this test").toBeGreaterThan(0);
    expect(lexers.filter((f) => !agents.includes(`src/analyzers/${f}`)), "undocumented built-in call-graph lexers").toEqual([]);
  });
});

// The packages build with TypeScript 7, whose `typescript` package is a `tsc`
// binary with no compiler API. Code that parses TypeScript at run time loads
// the TypeScript 6 API from `@typescript/typescript6`; an import of
// `typescript` would type-check against nothing and fail when it runs.
describe("architecture policy: TypeScript compiler API", () => {
  const TS_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["']typescript["']/;
  const API_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["']@typescript\/typescript6["']/;

  /**
   * Every JS/TS variant under `dir` (.ts .tsx .mts .cts .js .jsx .mjs .cjs,
   * declarations included), skipping SKIP_DIRS. walk() takes only .ts/.js/.mjs,
   * which would miss graview-face's .tsx sources.
   */
  function codeFiles(dir, files = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) codeFiles(full, files);
      else if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name)) files.push(full);
    }
    return files;
  }

  /** Files under `root`'s packages/, scripts/ and tests/ that import `typescript`, relative to `root`. */
  function typescriptImporters(root) {
    return ["packages", "scripts", "tests"]
      .filter((dir) => existsSync(join(root, dir)))
      .flatMap((dir) => codeFiles(join(root, dir)))
      .filter((file) => TS_IMPORT.test(readFileSync(file, "utf-8")))
      .map((file) => relative(root, file).replace(/\\/g, "/"));
  }

  /** Packages under `root`/packages whose src loads @typescript/typescript6, and those not declaring it. */
  function compilerApiUsers(root) {
    const packagesDir = join(root, "packages");
    const users = readdirSync(packagesDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(packagesDir, e.name, "src")))
      .filter((e) => codeFiles(join(packagesDir, e.name, "src")).some((f) => API_IMPORT.test(readFileSync(f, "utf-8"))))
      .map((e) => e.name);
    const undeclared = users.filter((name) => {
      const pkg = JSON.parse(readFileSync(join(packagesDir, name, "package.json"), "utf-8"));
      return !("@typescript/typescript6" in (pkg.dependencies ?? {}));
    });
    return { users, undeclared };
  }

  it("nothing imports the compiler API from `typescript`", () => {
    expect(typescriptImporters(ROOT), "import the compiler API from @typescript/typescript6").toEqual([]);
  });

  it("a package whose src loads the compiler API declares @typescript/typescript6 as a runtime dependency", () => {
    const { users, undeclared } = compilerApiUsers(ROOT);
    expect(users, "no package loads the compiler API: update this test").toEqual(expect.arrayContaining(["hench", "sourcevision"]));
    expect(undeclared).toEqual([]);
  });

  it("both checks scan .tsx sources", () => {
    const root = mkdtempSync(join(tmpdir(), "ndx-ts-api-policy-"));
    try {
      const src = join(root, "packages", "face", "src");
      mkdirSync(src, { recursive: true });
      writeFileSync(join(root, "packages", "face", "package.json"), JSON.stringify({ name: "face" }));
      // Specifier interpolated so this file does not itself match TS_IMPORT.
      const spec = "typescript";
      writeFileSync(join(src, "main.tsx"), `import ts from "${spec}";\nexport const App = () => <div>{ts.version}</div>;\n`);
      writeFileSync(join(src, "parse.tsx"), 'export const load = () => import("@typescript/typescript6");\n');
      // walk() alone would see neither file.
      expect(walk(root)).toEqual([]);
      expect(typescriptImporters(root)).toEqual(["packages/face/src/main.tsx"]);
      expect(compilerApiUsers(root)).toEqual({ users: ["face"], undeclared: ["face"] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("architecture policy: CLAUDE.md coverage cross-reference", () => {
  it("all documented tier boundary rules have enforcement tests", () => {
    // This is a declarative registry — it does not parse CLAUDE.md.
    // When you add a new tier boundary rule to CLAUDE.md, you MUST
    // add an entry to DOCUMENTED_POLICIES above. If this test has
    // fewer entries than the rules in CLAUDE.md, the gap is visible
    // in code review. Minimum: 12 policies.
    expect(DOCUMENTED_POLICIES.length).toBe(25);
  });

  for (const policy of DOCUMENTED_POLICIES) {
    it(`"${policy.rule}" is documented as enforced by ${policy.enforcedBy.split(" → ")[0]}`, () => {
      // Each entry must reference a real test file
      const testFile = policy.enforcedBy.split(" → ")[0];
      expect(
        ["architecture-policy.test.js", "domain-isolation.test.js", "boundary-check.test.ts"].includes(testFile),
        `Unknown enforcement test file: ${testFile}`,
      ).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------
// Zone-level import cycle detection
// ---------------------------------------------------------------------------

/**
 * Detects cycles in the zone-level import graph by reading
 * .sourcevision/zones.json and running DFS on zone crossings.
 *
 * A cycle at the zone level (e.g. A → B → C → A) is a severe
 * architectural violation that prevents independent extraction or
 * testing of any zone in the cycle.
 */
/**
 * Zone types that are excluded from cycle detection. Test and
 * infrastructure zones naturally cross boundaries (test files import
 * production code from multiple zones) — cycles among them are expected.
 *
 * Only production zones (domain, integration, orchestration, and untyped)
 * are required to be acyclic.
 */
const CYCLE_EXEMPT_ZONE_TYPES = new Set(["test", "infrastructure"]);
const CYCLE_EXCEPTIONS = new Map([
  ["incremental", "Small incremental analysis cluster; cycles with the multi-package 'web' zone due to packageFamily mismatch."],
  ["mcp", "Rex MCP tools cluster; cycles with the duplicate-named 'web' zone (first file in rex package) making intra-rex edges appear cross-package to the cycle detector."],
  ["refresh", "Small viewer refresh-throttle cluster in packages/web/; all observed cycle edges (refresh → web and web → refresh) are intra-packages/web imports, but the multi-package 'web' Louvain zone's first file is in packages/rex so packageFamily('web') resolves to 'rex', making these intra-package edges appear cross-package to the cycle detector."],
  ["refresh-throttle-pipeline", "Louvain renamed the 'refresh' zone to 'refresh-throttle-pipeline'; same packageFamily mismatch root cause — all files are intra-packages/web but the 'web' zone's first file resolves to rex, making the edges appear cross-package."],
  ["rex-core", "Small rex core cluster; cycles with the duplicate-named 'web' zone for the same packageFamily mismatch reason — both zones are in the rex package."],
  ["rex-recommend", "Small rex recommendation cluster; cycles with the duplicate-named 'web' zone for the same packageFamily mismatch reason."],
  ["rex-store", "Rex store/persistence cluster; cycles with the duplicate-named 'web' zone for the same packageFamily mismatch reason."],
  ["rex-unit", "Small rex unit cluster (src/core/tree.ts); cycles with the duplicate-named 'web' zone for the same packageFamily mismatch reason."],
  ["sync", "Small sync command cluster; cycles with the duplicate-named 'web' zone for the same packageFamily mismatch reason."],
  ["use", "Small hooks/utilities cluster; cycles with the multi-package 'web' zone due to packageFamily mismatch."],
  ["web-2", "Small viewer utility cluster; current SourceVision split still routes shared types through the web hub."],
  ["web-4", "Small viewer data-loading cluster; cycles with the multi-package 'web' zone for the same packageFamily mismatch reason as 'polling'."],
  ["web-server", "Web server cluster; cycles with the multi-package 'web' zone due to packageFamily mismatch."],
  ["web-viewer-search-overlay", "Search overlay component zone; confirmed genuine cycle with web-viewer — search-overlay.ts imports the NavigateTo type from ../api.js while components/index.ts re-exports SearchOverlay back. Also described in ZONES.md."],
  ["web-viewer", "Viewer facade cluster; cohesion now meets threshold but still cycles with the multi-package 'web' zone due to the packageFamily mismatch (web zone first file is rex)."],
]);

describe("architecture policy: zone import cycle detection", () => {
  it("no cycles exist among production zones in the zone-level import graph", (ctx) => {
    const zonesPath = join(ROOT, ".sourcevision/zones.json");
    if (!existsSync(zonesPath)) ctx.skip(ANALYSIS_ABSENT);

    const data = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const crossings = data.crossings || [];

    // Load zone types from .n-dx.json to identify test/infrastructure zones
    const configPath = join(ROOT, ".n-dx.json");
    const zoneTypes = loadZoneTypeOverrides(ROOT);

    // Build set of production zone IDs (exclude test and infrastructure zones)
    const productionZones = new Set();
    for (const zone of data.zones || []) {
      const type = zoneType(zone, zoneTypes);
      if ((!type || !CYCLE_EXEMPT_ZONE_TYPES.has(type)) && !CYCLE_EXCEPTIONS.has(zone.id)) {
        productionZones.add(zone.id);
      }
    }

    // Derive package family from zone file paths (e.g. "packages/web/..." → "web")
    // Zone IDs are plain kebab-case names — the package must be inferred from
    // the files that belong to each zone, not from the zone ID itself.
    const zoneToPackage = new Map();
    for (const zone of data.zones || []) {
      const firstFile = (zone.files || [])[0];
      if (firstFile && firstFile.startsWith("packages/")) {
        zoneToPackage.set(zone.id, firstFile.split("/")[1]);
      }
    }
    function packageFamily(zoneId) {
      return zoneToPackage.get(zoneId) ?? zoneId;
    }

    // Load zone pins from .n-dx.json to remap file→zone assignments
    const zonePins = existsSync(configPath)
      ? JSON.parse(readFileSync(configPath, "utf-8"))?.sourcevision?.zones?.pins ?? {}
      : {};

    // Build file-to-zone lookup with pins applied (pins override analyzed zones)
    const fileToZone = new Map();
    for (const zone of data.zones || []) {
      for (const file of zone.files || []) {
        fileToZone.set(file, zone.id);
      }
    }
    for (const [file, zoneId] of Object.entries(zonePins)) {
      fileToZone.set(file, zoneId);
    }

    // Rebuild crossings with pin-corrected zone assignments,
    // filtering out stale edges where the import no longer exists
    const correctedCrossings = [];
    for (const c of crossings) {
      // Verify the import still exists in the source file
      const srcPath = join(ROOT, c.from);
      if (existsSync(srcPath)) {
        const srcContent = readFileSync(srcPath, "utf-8");
        // Extract the target filename stem to check import presence
        const targetBase = c.to.split("/").pop().replace(/\.\w+$/, "");
        if (!srcContent.includes(targetBase)) continue; // import was removed
      }
      correctedCrossings.push({
        ...c,
        fromZone: fileToZone.get(c.from) ?? c.fromZone,
        toZone: fileToZone.get(c.to) ?? c.toZone,
      });
    }

    // Build directed adjacency list from zone crossings (production zones only,
    // excluding intra-package edges — sub-zones within a single package naturally
    // have bidirectional dependencies that are not architectural violations)
    const graph = new Map();
    for (const c of correctedCrossings) {
      if (c.fromZone === c.toZone) continue; // skip self-edges
      if (!productionZones.has(c.fromZone) || !productionZones.has(c.toZone)) continue;
      if (packageFamily(c.fromZone) === packageFamily(c.toZone)) continue; // skip intra-package
      if (!graph.has(c.fromZone)) graph.set(c.fromZone, new Set());
      graph.get(c.fromZone).add(c.toZone);
    }

    // DFS cycle detection
    const WHITE = 0, GRAY = 1, BLACK = 2;
    const color = new Map();
    const cycles = [];

    for (const node of graph.keys()) {
      if (!color.has(node)) color.set(node, WHITE);
    }
    // Also add nodes that are only targets
    for (const [, targets] of graph) {
      for (const t of targets) {
        if (!color.has(t)) color.set(t, WHITE);
      }
    }

    function dfs(node, path) {
      color.set(node, GRAY);
      path.push(node);

      const neighbors = graph.get(node) || new Set();
      for (const next of neighbors) {
        if (color.get(next) === GRAY) {
          // Found a cycle — extract it from the path
          const cycleStart = path.indexOf(next);
          const cycle = path.slice(cycleStart).concat(next);
          cycles.push(cycle);
        } else if (color.get(next) === WHITE) {
          dfs(next, path);
        }
      }

      path.pop();
      color.set(node, BLACK);
    }

    for (const [node, c] of color) {
      if (c === WHITE) {
        dfs(node, []);
      }
    }

    if (cycles.length > 0) {
      const descriptions = cycles.map(
        (c) => `  ${c.join(" → ")}`
      );
      expect.fail(
        [
          `Zone-level import cycles detected (${cycles.length} cycle${cycles.length > 1 ? "s" : ""}):`,
          "",
          ...descriptions,
          "",
          "Zone cycles create tightly-coupled clusters that cannot be independently",
          "extracted, tested, or evolved. Fix by:",
          "  1. Extracting shared symbols to a neutral module (shared-types, foundation)",
          "  2. Inverting the dependency direction so utilities don't depend on consumers",
          "  3. Using zone pins to correct misclassified files",
        ].join("\n"),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Zone-boundary coupling guard for non-web packages
// ---------------------------------------------------------------------------

/**
 * Ensures non-web package families (hench, rex, sourcevision, root) maintain
 * zero inter-package coupling. Currently enforced indirectly by gateway and
 * spawn-only rules, but this test makes the invariant explicit so that new
 * packages cannot accumulate coupling without a test failure.
 *
 * This test reads zone crossings from zones.json and asserts that no
 * production zone in the listed package families has outbound edges to
 * zones in a different package family — confirming coupling === 0.
 */
describe("architecture policy: non-web zone coupling guard", () => {
  it("non-web package families have zero inter-family zone coupling", (ctx) => {
    const zonesPath = join(ROOT, ".sourcevision/zones.json");
    if (!existsSync(zonesPath)) ctx.skip(ANALYSIS_ABSENT);

    const configPath = join(ROOT, ".n-dx.json");

    const data = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const crossings = data.crossings || [];

    // Load zone types to exclude test/infrastructure zones
    const zoneTypes = loadZoneTypeOverrides(ROOT);

    const productionZones = new Set();
    for (const zone of data.zones || []) {
      const type = zoneType(zone, zoneTypes);
      if (!type || !CYCLE_EXEMPT_ZONE_TYPES.has(type)) {
        productionZones.add(zone.id);
      }
    }

    // Load zone pins
    const zonePins = existsSync(configPath)
      ? JSON.parse(readFileSync(configPath, "utf-8"))?.sourcevision?.zones?.pins ?? {}
      : {};

    // Build file-to-zone with pins
    const fileToZone = new Map();
    for (const zone of data.zones || []) {
      for (const file of zone.files || []) {
        fileToZone.set(file, zone.id);
      }
    }
    for (const [file, zoneId] of Object.entries(zonePins)) {
      fileToZone.set(file, zoneId);
    }

    // Derive package family from zone file paths (same logic as cycle detection)
    const zoneToPackage = new Map();
    for (const zone of data.zones || []) {
      const firstFile = (zone.files || [])[0];
      if (firstFile && firstFile.startsWith("packages/")) {
        zoneToPackage.set(zone.id, firstFile.split("/")[1]);
      }
    }
    function packageFamily(zoneId) {
      return zoneToPackage.get(zoneId) ?? zoneId;
    }

    // Domain package families that must remain coupling-free with each other.
    // web is excluded (has legitimate cross-package coupling via gateways).
    // llm-client (foundation) is excluded as a *target* — all tiers may import
    // from foundation by design. But llm-client as a *source* must not import
    // from domain packages (enforced separately by foundation tier boundary test).
    const COUPLING_FREE_FAMILIES = new Set([
      "packages-hench",
      "packages-rex",
      "packages-sourcevision",
    ]);

    // Foundation tier — imports *to* these families are always allowed
    const FOUNDATION_FAMILIES = new Set([
      "packages-llm-client",
      "packages-lang-kit",
    ]);

    const violations = [];

    for (const c of crossings) {
      const fromZone = fileToZone.get(c.from) ?? c.fromZone;
      const toZone = fileToZone.get(c.to) ?? c.toZone;

      if (fromZone === toZone) continue;
      if (!productionZones.has(fromZone) || !productionZones.has(toZone)) continue;

      const fromFamily = packageFamily(fromZone);
      const toFamily = packageFamily(toZone);

      if (fromFamily === toFamily) continue; // intra-package, OK

      // Imports to foundation tier are always allowed (by-design)
      if (FOUNDATION_FAMILIES.has(toFamily)) continue;

      // Only flag if both families are in the coupling-free set
      if (COUPLING_FREE_FAMILIES.has(fromFamily) && COUPLING_FREE_FAMILIES.has(toFamily)) {
        violations.push(`${fromZone} → ${toZone} (${c.from} → ${c.to})`);
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "Non-web package families have inter-family zone coupling.",
          "These packages must remain coupling-free (enforced by gateway and spawn-only rules).",
          "",
          "Violations:",
          ...violations.map((v) => `  - ${v}`),
          "",
          "To fix: route the import through a gateway module, or extract shared types to @n-dx/llm-client.",
        ].join("\n"),
      );
    }
  });
});

describe("architecture policy: intra-package layering staleness", () => {
  it("KNOWN_VIOLATIONS list contains no stale entries (all files exist on disk)", () => {
    const stale = [];
    for (const rel of KNOWN_VIOLATIONS) {
      const full = join(ROOT, rel);
      if (!existsSync(full)) {
        stale.push(rel);
      }
    }

    if (stale.length > 0) {
      const msg = [
        "KNOWN_VIOLATIONS list contains files that no longer exist on disk.",
        "Remove stale entries — the violation has been resolved (file deleted/moved):",
        "",
        ...stale.map((s) => `  - ${s}`),
      ].join("\n");

      expect.fail(msg);
    }
  });

  it("KNOWN_VIOLATIONS entries still contain the violating import", () => {
    const resolved = [];
    for (const rel of KNOWN_VIOLATIONS) {
      const full = join(ROOT, rel);
      if (!existsSync(full)) continue; // covered by staleness test above

      const content = readFileSync(full, "utf-8");
      const cliImportPattern = /from\s+["']\.\.\/cli\//;
      if (!cliImportPattern.test(content)) {
        resolved.push(rel);
      }
    }

    if (resolved.length > 0) {
      const msg = [
        "KNOWN_VIOLATIONS entries no longer contain the violating import.",
        "The violation has been resolved — remove these entries from KNOWN_VIOLATIONS:",
        "",
        ...resolved.map((r) => `  - ${r}`),
      ].join("\n");

      expect.fail(msg);
    }
  });
});

/**
 * Production sources that import node:child_process outside the allowlist.
 *
 * Deliberately its own walk rather than `walk()`: that one skips `.claude`
 * wholesale, which would leave the generated iso-map skill script — an
 * allowlisted child_process user that ci.js does scan — unchecked here. Only
 * the policy's `excludeDirs` (agent worktrees, local harness scratch) are
 * left out, the same as ci.js.
 */
function childProcessViolations() {
  const skipNames = new Set(["node_modules", "dist", ".git", ".rex", ".hench", ".sourcevision", ".ndx"]);
  const excluded = new Set(Object.keys(CHILD_PROCESS_POLICY.excludeDirs));
  const violations = [];

  (function scan(dir) {
    for (const entry of readdirSync(dir)) {
      if (skipNames.has(entry)) continue;
      const full = join(dir, entry);
      const rel = relative(ROOT, full).replace(/\\/g, "/");
      if (statSync(full).isDirectory()) {
        if (!excluded.has(rel)) scan(full);
        continue;
      }
      // Same file set as ci.js's scanner: every JS/TS module flavour.
      if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry) || /\.d\.[cm]?ts$/.test(entry)) continue;
      if (ALLOWED.has(rel)) continue;
      if (/\.test\.(?:[cm]?[jt]s|[jt]sx)$/.test(rel) || /(?:^|\/)tests?\//.test(rel)) continue;

      const content = readFileSync(full, "utf-8");
      if (
        /from\s+["'](?:node:)?child_process["']/.test(content) ||
        /require\(["'](?:node:)?child_process["']\)/.test(content)
      ) {
        violations.push(rel);
      }
    }
  })(ROOT);

  return violations;
}

describe("architecture policy: process execution", () => {
  it("ALLOWED list contains no stale entries (all files exist on disk)", () => {
    const stale = [];
    for (const rel of ALLOWED) {
      const full = join(ROOT, rel);
      if (!existsSync(full)) {
        stale.push(rel);
      }
    }

    if (stale.length > 0) {
      const msg = [
        "ALLOWED list contains files that no longer exist on disk.",
        "Remove stale entries or update paths after renames/moves:",
        "",
        ...stale.map((s) => `  - ${s}`),
      ].join("\n");

      expect.fail(msg);
    }
  });

  it("every allowlist entry gives a reason", () => {
    const unexplained = CHILD_PROCESS_POLICY.allowed.filter((e) => !e.reason?.trim()).map((e) => e.path);
    expect(unexplained, "child-process-allowlist.json entries without a reason").toEqual([]);
  });

  it("no direct child_process imports outside allowed files", () => {
    const violations = childProcessViolations();

    if (violations.length > 0) {
      const msg = [
        "Direct child_process imports found outside allowed files.",
        "Use @n-dx/llm-client exec(), spawnTool(), or spawnManaged() instead.",
        "",
        "Violations:",
        ...violations.map((v) => `  - ${v}`),
        "",
        "If this is a legitimate exception, add the file, with a reason, to",
        "packages/core/child-process-allowlist.json",
      ].join("\n");

      expect.fail(msg);
    }
  });

  // `ndx ci` enforces the same rule from ci.js with its own scanner. Both read
  // the shared allowlist, but the walk, the test-file filter and the import
  // pattern are still two implementations — this checks that they agree, so a
  // file one enforcement point allows is never rejected by the other.
  it("ndx ci's architecture-policy step reaches the same verdict as this test", () => {
    const ci = checkArchitecturePolicy(ROOT);
    expect([...ci.violations].sort()).toEqual(childProcessViolations().sort());
    expect(ci.ok).toBe(true);
  });

  // The allowlist names n-dx's own files, so the step must not apply elsewhere.
  describe("scope: only the n-dx monorepo", () => {
    it("the n-dx repo is recognised as the monorepo", () => {
      expect(isNdxMonorepo(ROOT)).toBe(true);
    });

    it("a user project that imports child_process is not the monorepo", () => {
      const dir = mkdtempSync(join(tmpdir(), "ndx-arch-scope-"));
      try {
        writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "my-app" }));
        mkdirSync(join(dir, "scripts"));
        writeFileSync(
          join(dir, "scripts", "release.js"),
          'import { execFileSync } from "node:child_process";\nexecFileSync("true");\n',
        );
        // The scanner alone would flag it; the scope check is what spares it.
        expect(checkArchitecturePolicy(dir).violations).toEqual(["scripts/release.js"]);
        expect(isNdxMonorepo(dir)).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    // POSIX only: chmod 000 does not stop the owner on Windows, and root reads anything.
    it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
      "names a file it cannot read by the read error, not as a violation",
      () => {
        const dir = mkdtempSync(join(tmpdir(), "ndx-arch-unreadable-"));
        try {
          mkdirSync(join(dir, "scripts"));
          writeFileSync(join(dir, "scripts", "release.js"), 'console.log("release");\n');
          chmodSync(join(dir, "scripts", "release.js"), 0o000);
          const result = checkArchitecturePolicy(dir);
          expect(result.ok).toBe(false);
          expect(result.violations).toHaveLength(1);
          expect(result.violations[0]).toMatch(/^cannot read scripts\/release\.js: EACCES/);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );

    // The step `ndx ci` runs: on the monorepo it is the allowlist rule plus any
    // ci.restrictedImports rule, and the allowlist rule names its own file.
    it("ndx ci's step enforces the allowlist on the monorepo", async () => {
      const step = await checkRestrictedImports(ROOT);
      expect(step.applies).toBe(true);
      expect(step.ok).toBe(true);

      const dir = mkdtempSync(join(tmpdir(), "ndx-arch-monorepo-"));
      try {
        writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "n-dx" }));
        mkdirSync(join(dir, "packages", "core"), { recursive: true });
        writeFileSync(join(dir, "packages", "core", "child-process-allowlist.json"), "{}");
        writeFileSync(join(dir, "packages", "core", "rogue.js"), 'import { spawn } from "child_process";\n');
        const rogue = await checkRestrictedImports(dir);
        expect(rogue.ok).toBe(false);
        expect(rogue.violations).toHaveLength(1);
        expect(rogue.violations[0]).toContain("packages/core/rogue.js");
        expect(rogue.violations[0]).toContain("packages/core/child-process-allowlist.json");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    // A configured rule must see every JS/TS module flavour a project has, not
    // only .ts/.js/.mjs — a React app's .tsx imports used to pass unchecked.
    it("a configured rule checks .tsx, .jsx, .cjs, .mts and .cts sources", async () => {
      const dir = mkdtempSync(join(tmpdir(), "ndx-arch-flavours-"));
      try {
        writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "my-app" }));
        writeFileSync(
          join(dir, ".n-dx.json"),
          JSON.stringify({ ci: { restrictedImports: [{ module: "axios", allow: [] }] } }),
        );
        mkdirSync(join(dir, "src"));
        const files = ["App.tsx", "View.jsx", "legacy.cjs", "api.mts", "cfg.cts"];
        for (const f of files) {
          const body = f.endsWith("cjs") || f.endsWith("cts") ? 'const a = require("axios");\n' : 'import a from "axios";\n';
          writeFileSync(join(dir, "src", f), body);
        }
        writeFileSync(join(dir, "src", "types.d.mts"), 'import type { AxiosInstance } from "axios";\n');
        writeFileSync(join(dir, "src", "App.test.tsx"), 'import a from "axios";\n');
        const step = await checkRestrictedImports(dir);
        const flagged = step.violations.map((v) => v.split(" ")[0]).sort();
        expect(flagged).toEqual(files.map((f) => `src/${f}`).sort());
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    // The way out for a directory the walk cannot list outside git (a bind
    // mount owned by another uid, a lost+found): the project excludes it.
    it("a configured rule's excludeDirs keeps the scan out of those directories", async () => {
      const dir = mkdtempSync(join(tmpdir(), "ndx-arch-exclude-"));
      try {
        writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "my-app" }));
        writeFileSync(
          join(dir, ".n-dx.json"),
          JSON.stringify({ ci: { restrictedImports: [{ module: "axios", allow: [], excludeDirs: ["data/db/", "./vendor"] }] } }),
        );
        for (const sub of ["src", join("data", "db"), "vendor", "data"]) mkdirSync(join(dir, sub), { recursive: true });
        for (const file of ["src/a.js", "data/db/b.js", "vendor/c.js", "data/d.js"]) {
          writeFileSync(join(dir, file), 'import a from "axios";\n');
        }
        const step = await checkRestrictedImports(dir);
        expect(step.violations.map((v) => v.split(" ")[0]).sort()).toEqual(["data/d.js", "src/a.js"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("refuses an excludeDirs entry that leaves the project or is not a path", async () => {
      const dir = mkdtempSync(join(tmpdir(), "ndx-arch-exclude-bad-"));
      try {
        writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "my-app" }));
        for (const excludeDirs of [["../other"], ["/abs"], [""], ["."], "data", [3]]) {
          writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ ci: { restrictedImports: [{ module: "axios", excludeDirs }] } }));
          const step = await checkRestrictedImports(dir);
          expect(step.ok, JSON.stringify(excludeDirs)).toBe(false);
          expect(step.violations.join("\n")).toContain("ci.restrictedImports[0].excludeDirs");
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Zone cohesion CI gate
// ---------------------------------------------------------------------------

/**
 * Enforces a minimum cohesion threshold for production zones.
 *
 * The current codebase has a bimodal distribution: healthy zones ≥ 0.58
 * and problem zones ≤ 0.44. A threshold of 0.5 catches all current
 * structural outliers without flagging any currently healthy zone,
 * making it a zero-false-positive enforcement rule.
 *
 * Zones below the threshold must either:
 *   1. Be refactored to improve cohesion
 *   2. Be merged into a more cohesive parent zone
 *   3. Be added to COHESION_EXCEPTIONS with a justification
 */
/**
 * Why a gate is being skipped rather than passed.
 *
 * The zone gates read the committed `.sourcevision/` baseline (zones.json,
 * zones/), so they run in CI against the zones as last committed; no CI step
 * runs `ndx analyze`. The inputs are absent only in a checkout that lacks the
 * baseline. These gates used to `return` then, which vitest counts as a pass —
 * it reported "checked, fine" while checking nothing, and a zone sitting at
 * cohesion 0.25 went unnoticed. Skipping says "not run".
 *
 * See TESTING.md — "Which architecture gates run where".
 */
const ANALYSIS_ABSENT =
  "no .sourcevision analysis in this checkout — run `ndx analyze --deep .` to exercise this gate";

const COHESION_THRESHOLD = 0.5;

/**
 * Minimum file count for the cohesion gate to apply.
 *
 * Cohesion is the ratio of internal-to-total edges; for very small zones a
 * single missing edge swings the metric by 0.2+, producing false positives
 * that whack-a-mole between Louvain re-clusterings. The project already
 * documents 5 files as the reliability floor (see CLAUDE.md, web-shared
 * governance section). Zones below this size are skipped here and governed
 * by structural rules instead (two-consumer rule, boundary-check tests).
 */
const MIN_FILES_FOR_COHESION_GATE = 5;

/**
 * Zones exempt from the cohesion gate with documented justifications.
 * Each entry must explain why the zone cannot meet the threshold and
 * what structural condition would allow removing the exemption.
 * Empty is the normal state; the staleness test below still checks any entry
 * added later.
 */
const COHESION_EXCEPTIONS = new Map([]);

describe("architecture policy: zone cohesion gate", () => {
  it(`all production zones meet minimum cohesion threshold (${COHESION_THRESHOLD})`, (ctx) => {
    const zonesDir = join(ROOT, ".sourcevision/zones");
    if (!existsSync(zonesDir)) ctx.skip(ANALYSIS_ABSENT);

    const zoneTypes = loadZoneTypeOverrides(ROOT);

    const violations = [];

    for (const dir of readdirSync(zonesDir)) {
      const summaryPath = join(zonesDir, dir, "summary.json");
      if (!existsSync(summaryPath)) continue;

      const summary = JSON.parse(readFileSync(summaryPath, "utf-8"));
      const cohesion = summary.riskMetrics?.cohesion;

      // Skip zones without cohesion metrics
      if (cohesion === undefined || cohesion === null) continue;

      // Skip statistically-noisy small zones (see MIN_FILES_FOR_COHESION_GATE)
      const fileCount = summary.fileCount ?? summary.files?.length ?? 0;
      if (fileCount < MIN_FILES_FOR_COHESION_GATE) continue;

      // Skip test/infrastructure zones
      const type = zoneType({ id: dir, files: summary.files }, zoneTypes);
      if (type && CYCLE_EXEMPT_ZONE_TYPES.has(type)) continue;

      // Skip exempted zones
      if (COHESION_EXCEPTIONS.has(dir)) continue;

      if (cohesion < COHESION_THRESHOLD) {
        violations.push(`${dir}: cohesion ${cohesion} < ${COHESION_THRESHOLD}`);
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          `Zones below minimum cohesion threshold (${COHESION_THRESHOLD}):`,
          "",
          ...violations.map((v) => `  - ${v}`),
          "",
          "To fix:",
          "  1. Refactor the zone to improve internal cohesion",
          "  2. Merge into a more cohesive parent zone",
          "  3. Add to COHESION_EXCEPTIONS with justification (last resort)",
        ].join("\n"),
      );
    }
  });

  it("COHESION_EXCEPTIONS contains no stale entries", (ctx) => {
    const zonesDir = join(ROOT, ".sourcevision/zones");
    if (!existsSync(zonesDir)) ctx.skip(ANALYSIS_ABSENT);

    const stale = [];
    for (const [zoneId] of COHESION_EXCEPTIONS) {
      const summaryPath = join(zonesDir, zoneId, "summary.json");
      if (!existsSync(summaryPath)) {
        stale.push(zoneId);
        continue;
      }
      const summary = JSON.parse(readFileSync(summaryPath, "utf-8"));
      const cohesion = summary.riskMetrics?.cohesion;
      const fileCount = summary.fileCount ?? summary.files?.length ?? 0;
      if (fileCount < MIN_FILES_FOR_COHESION_GATE) {
        stale.push(`${zoneId} (zone has ${fileCount} files; auto-skipped by size threshold)`);
        continue;
      }
      if (cohesion !== undefined && cohesion >= COHESION_THRESHOLD) {
        stale.push(`${zoneId} (cohesion ${cohesion} now meets threshold)`);
      }
    }

    if (stale.length > 0) {
      expect.fail(
        [
          "COHESION_EXCEPTIONS contains zones that no longer need exemption:",
          "",
          ...stale.map((s) => `  - ${s}`),
          "",
          "Remove the stale entry — the zone meets the cohesion threshold or no longer exists.",
        ].join("\n"),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Zone folders match zones.json
// ---------------------------------------------------------------------------

/**
 * Compare a zones/ folder tree with the zones that should write to it, level
 * by level, the way sourcevision's emitter lays it out: a zone writes to the
 * last segment of its id with ":" → "-" (`zoneFolderName` in
 * packages/sourcevision/src/analyzers/zone-output.ts), and its sub-zones to
 * `<folder>/zones/`. Returns folders no zone writes to (stale) and zones with
 * no summary.json (missing), as paths relative to `zonesDir`.
 */
function compareZoneFolders(zonesDir, zones, prefix = "") {
  const stale = [];
  const missing = [];
  const owners = new Map();
  for (const zone of zones) {
    const name = zone.id.split("/").pop().replace(/:/g, "-");
    owners.set(name, [...(owners.get(name) ?? []), zone]);
  }
  for (const [name, zonesHere] of owners) {
    if (!existsSync(join(zonesDir, name, "summary.json"))) {
      missing.push(...zonesHere.map((z) => `${prefix}${name} (${z.id})`));
    }
  }
  if (!existsSync(zonesDir)) return { stale, missing };
  for (const entry of readdirSync(zonesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const zonesHere = owners.get(entry.name);
    if (!zonesHere) {
      stale.push(`${prefix}${entry.name}`);
      continue;
    }
    const nested = compareZoneFolders(
      join(zonesDir, entry.name, "zones"),
      zonesHere.flatMap((z) => z.subZones ?? []),
      `${prefix}${entry.name}/zones/`,
    );
    if (existsSync(join(zonesDir, entry.name, "zones")) && !zonesHere.some((z) => z.subZones?.length)) {
      stale.push(`${prefix}${entry.name}/zones`);
    }
    stale.push(...nested.stale);
    missing.push(...nested.missing);
  }
  return { stale, missing };
}

describe("architecture policy: zone folders match zones.json", () => {
  const zonesPath = join(ROOT, ".sourcevision/zones.json");
  const zonesDir = join(ROOT, ".sourcevision/zones");

  it("every folder under .sourcevision/zones, at every level, belongs to a zone in zones.json", (ctx) => {
    if (!existsSync(zonesPath) || !existsSync(zonesDir)) ctx.skip(ANALYSIS_ABSENT);

    const { zones } = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const { stale, missing } = compareZoneFolders(zonesDir, zones);

    if (stale.length > 0 || missing.length > 0) {
      expect.fail(
        [
          "The .sourcevision/zones folders do not match zones.json:",
          "",
          ...stale.map((s) => `  - stale folder: ${s}`),
          ...missing.map((m) => `  - no summary.json: ${m}`),
          "",
          "A stale folder reads as a current zone to every consumer of the baseline.",
          "Re-run `ndx analyze --deep .` (its prune removes stale folders) and commit the result.",
        ].join("\n"),
      );
    }
  });

  it("reports a stale folder added back to a copy of the baseline", (ctx) => {
    if (!existsSync(zonesPath) || !existsSync(zonesDir)) ctx.skip(ANALYSIS_ABSENT);

    const { zones } = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const parent = zones.find((z) => z.subZones?.length);
    const copy = mkdtempSync(join(tmpdir(), "ndx-zone-folders-"));
    try {
      cpSync(zonesDir, copy, { recursive: true });
      mkdirSync(join(copy, "retired-zone"));
      const parentFolder = parent.id.split("/").pop().replace(/:/g, "-");
      mkdirSync(join(copy, parentFolder, "zones", "retired-sub-zone"));

      const { stale } = compareZoneFolders(copy, zones);
      expect(stale).toEqual(
        expect.arrayContaining(["retired-zone", `${parentFolder}/zones/retired-sub-zone`]),
      );
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Boundary file import-graph edge count assertions
// ---------------------------------------------------------------------------

/**
 * For large zones (355+ files), cohesion thresholds are statistically
 * insensitive — a single file change moves the metric by ≤ 0.003.
 * Instead of relying solely on cohesion, we assert maximum inbound
 * import counts on specific boundary files (gateways, barrels).
 *
 * If a boundary file's import count exceeds its cap, the gateway surface
 * has grown beyond its documented scope and needs review.
 */
const BOUNDARY_FILES = [
  {
    file: "packages/web/src/viewer/external.ts",
    maxExports: 70,
    description: "viewer outbound gateway (schema types, shared utilities, messaging). Raised from 68 to 70 for identityKey and the KnownPerson type: the assignee picker shows the server's people list and the Mine filter matches a row's assignee to the current user, and both sides must agree that `Ann <ann@x.io>` and `ann@x.io` are one person. The server dedupes the list by that key, so it lives once in shared/people.ts; a viewer copy could key people differently from the list it filters. Raised from 67 to 68 for PROJECT_LANGUAGES: Settings › Project builds its language select from the list the project-settings route validates against, in shared/project-languages.ts, which config-language-parity.test.js holds to lang-kit. The select had its own copy, which offered four of the seven languages and so let the viewer and the server disagree about what can be saved. Raised from 62 to 67 for the queue plan (0.10.0 Sidecar, story 21): laneSteps, stepExtraFlags and the QueuePlan, PlannedLane and PlannedTask types. Live's Ready next and the Sidecar run-plan card both draw ndx work --plan-queue lanes, and the card's Start lane and Copy commands split a lane's && chain into the same steps the server's carry-out starts; one definition in shared/queue-plan.ts replaces the viewer-local QueuePlan copy, so the card cannot copy a command the server would build differently. Raised from 60 to 62 for the SidecarChangeSet and SidecarChangeSetEdit types (0.10.0 Sidecar, story 11): the change-set card draws the items the server read against the PRD and sends the operator's edits back with the approval, and the Plan tree draws the same items as ghost rows. The server reads and writes both shapes, so they live once in shared/sidecar-card.ts; a viewer mirror would let a renamed field drop an edit or a ghost row without a compile error. Raised from 59 to 60 for SIDECAR_SESSION_ENDED_REASON (0.10.0 Sidecar, UX8): ending a session withdraws its waiting cards with that reason, and the drawer draws such a card as denied with the note \"session ended\" rather than as withdrawn. The reason is the only signal that tells the two withdrawals apart, so the server's end route and the drawer read it from shared/sidecar-card.ts; a viewer-local copy would let a rewording on the server quietly turn every session-end card back into a plain withdrawal. Raised from 58 to 59 for childCarriesPriority: the tree's inline add form and the detail panel's add-child form both decide whether a new child keeps a priority, and a v2 subtask carries none (rex's change-add rule refuses one). The detail panel had its own copy and the inline form had none, so the tree still offered and sent a priority the server could only refuse; one rule beside childTypeOf in shared/item-type.ts keeps the two forms from disagreeing again. Raised from 44 to 58 for the item-type vocabulary (ItemType, itemTypeOf, isRootType, isWorkItemType, isContainerType, childTypeOf, parentTypesOf, isValidParentType, canAddChildType, itemTypeLabel, itemTypePlural, itemTypeEmoji, criteriaLabel, CRITERIA_LABEL): schema v2 replaced `level` with `type`, and the one module that still reads a v1 level is shared/item-type.ts, so every viewer read of a node type now goes through it. These fourteen replace more than they add — viewer/components/prd-tree/levels.ts (a second level hierarchy that had already drifted from rex: it said a subtask holds nothing, rex says it holds a subtask), six separate copies of LEVEL_LABELS, two emoji tables and three parent/child tables, all of which could disagree with each other and with the store. Only accessors cross the boundary; the tables stay behind the module so no consumer can index one and skip the v1 fallback. Raised from 41 to 44 for the run-mode vocabulary (RunMode, MAX_DASHBOARD_ITERATIONS, MIN_DASHBOARD_ITERATIONS): the picker on Start now sends the mode the execute route validates and the hub queue replays, and its number input clamps to the bounds that route enforces — a viewer-local copy of either would be stopped by a 400 after the click rather than by an input that will not go further, which is the failure the clamp exists to prevent. Raised from 35 to 41 for the run-option table (0.8.0, Prepare task modal): RUN_OPTION_SPECS, checkRunOptions and workCommandArgs plus the RunOptions, RunOptionKey and HubMemoryPressure types. The modal prints the `ndx work` command a dashboard Execute spawns and must build it with the server's own builder (workCommandArgs) so the copied command is the run, check per-run values against the same allow-list the execute route enforces, and read hub admission's pressure vocabulary — a viewer-local copy of any of them would be a second definition free to drift from the one the server applies. Raised from 34 to 35 for HUB_PATH (0.8.0, hub navigation): the hub serves its project chooser at a fixed /hub, and the viewer links back to it — the one address the viewer builds that must NOT carry its base path, since the chooser sits above every project rather than inside one. Both sides read the constant from shared/base-path.ts so the path the hub routes and the path the viewer links cannot drift; hubUrl() in viewer/base-path.ts is the sole call site, and exists so the neighbouring appUrl() is not reached for instead. Raised from 33 to 34 for resolveViewAlias (0.8.0 PR 23, redirect aliases): the bottom-bar's freshness/completion indicators still navigate to the pre-merge view ids (INDICATOR_VIEWS in status-indicators.ts), and route-state.ts's pathname parser has to resolve the same old-path-to-stage table the server's SPA catch-all redirects with — one alias table in shared/view-routing.ts, reached here rather than duplicated. Raised from 32 to 33 for frameIsForWorkspace: the workspace-tag filter lives in the messaging pipeline and raw socket consumers need the same predicate, which they may reach only through this gateway. Raised from 30 to 32 for detectViewerBasePath and workspaceKeyFromBasePath — the /w/<key>/ workspace slot (0.8.0 PR 12) is part of the viewer's base path and must be read through the same shared helper the server strips it with. Raised from 26 to 30 for the four base-path helpers (detectBasePath, withBasePath, stripBasePath, webSocketUrl) the viewer needs to run under the hub's /p/<id>/ prefix (0.7.0 PR 8): they live in src/shared so the hub strips exactly what the viewer prefixes, and the viewer may reach shared/ only through this gateway.",
  },
  {
    file: "packages/web/src/server/rex-gateway.ts",
    maxExports: 147, // Independent image-attachment, usage-reader, short-title, assignee-filter, area-scan and PRD-presence additions.
    description: "web→rex gateway (Raised from 146 to 147 for rexDirHoldsPrd: Live's Ready next and the Sidecar run-plan card tell a project with no PRD to run init rather than migrate, and what counts as a PRD in either layout (product/, prd_tree/, prd.md, prd.json) is rex's rule, the one `rex init` and rex's error formatting check; prdLayout alone says v1 whenever product/ is absent, and a web-local probe would be a second definition free to drift. Raised from 144 to 146 for scanForAreas and addAreas: Plan's Scan code for areas proposes product-map areas from the analysis on disk and New area adds one by hand. Which zones or folders make an area, what counts as a duplicate of a live area, and the seed capability every new area carries so a change can be placed on it are rex's rules, the ones the planned `rex product scan` will run; a web-local scan or insert would be a second definition free to drift. Raised from 142 to 144 for scheduleShortTitles and loadGenerateShortTitles: an item the dashboard creates or retitles without a short title is named by rex's own light-tier call, made after the route has answered, only for a title past ten words and only while rex.generateShortTitles is on; the prompt, the ten-word bound, the dropping of a name an open item already shows and the write under the PRD lock are rex's, the ones `rex add`, MCP add_item and edit_item run, so a web-local model call would be a second generator free to drift. The Workflow page shows and saves that setting, and the value rex acts on merges rex's config.json with the project config, which is rex's loader to do; a web-local read of .n-dx.json alone would report on while `ndx config rex.generateShortTitles false` had turned it off. Held at 144 when nameCheckBeforeWrite replaced assertShortTitleAvailable: a title rename or a reopen can give an item a name an open item already shows, so the PATCH and bulk routes check every name-changing write by the rule rex owns, not only a new short title. Raised from 141 to 142 for resolveActor: the Inbox and Changes assignee filter defaults to Mine, and who \"me\" is must be the identity `ndx work --mine` selects by (git user.name and user.email, else the OS user); a web-local git config read would be a second definition, and the dashboard's Mine could then disagree with the CLI's. Raised from 140 to 141 for assertShortTitleAvailable: the detail panel's short-title edit is refused, naming the colliding item, when an open item already shows that name, and which items hold a name (pending, in_progress, blocked, deferred) and how names compare are rex's rule, the one add_item, edit_item and the rex CLI refuse by; the check runs inside the PATCH route's own store transaction, so a web-local copy would be a second definition free to drift. Raised from 139 to 140 for extractRexTokenEvents, the shared Rex completion diagnostics reader replacing the dashboard copy. Raised from 137 to 139 for attachImages and AttachmentError: Quick Add's image attachments are stored in the new change's own folder, which only rex's reader can locate, under the PRD lock so a concurrent placement cannot move the folder mid-write; which files are accepted (type, signature, size) is rex's rule, and the typed error lets the route answer 400 rather than 500. Held at 137 when changeWorkShape came in for the runsAsOneTask flag: whether a v2 change is itself the unit `ndx work` runs (no live tasks, no nested change) is rex's selection rule, so the served PRD, the change rows and the run-settings save read it rather than a web-local count of tasks that would call a container runnable; the unused RecordPlacementResult type left to make room. Lowered from 138 to 137 when findActionableWork came in for GET /api/hench/ready: on a v2 tree Ready to run lists every unit `ndx work --auto` could pick by rex's v2 selector, the one hench runs, so Inbox changes and a change's gates are judged as selection judges them; the v1 selector over the projection picked Inbox changes. The unused ProposalFeature and ProposalTask types left to make room. Held at 138 when handleUpdateTaskStatus and validateTransition came in for the Sidecar's propose_status card: the card quotes rex's transition rule before approval and approval writes through the handler MCP update_task_status runs, so completion checks, the completion hold and claims stay rex's; a web-local status write would be a second definition of a status change. The unused LegacyPrdMigrationResult and PlacementProposal types left to make room. Raised from 137 to 138 for isInboxChange: the status route's Inbox count and the change rows' `inbox` flag are rex's rule, the one get_prd_status counts by (an open change with needsPlacement, with or without a live capability to place it on); awaitsPlacement is the narrower hold and counted differently, so a web-local needsPlacement check would be a second definition of the count. Held at 137 when recordUnplacement came in for POST /api/rex/changes/:id/unplace: taking back a touches is rex's rule, refusing a cancelled change and running the v2 rules as recordPlacement does, where the route had edited touches itself; the unused RecordProposalOptions type left to make room. Held at 137 when suggestPlacements replaced suggestPlacement: the area read and GET /api/rex/changes/placements rank every Inbox change, and per-change calls rebuilt rex's tree index, placement nodes and open amenders each time, O(Inbox × tree); a single ref is a one-element batch. Held at 137 when computeEdges came in for the area view: which constraints bind an area or capability (`boundBy`, a constraint on an area binds its capabilities) is rex's rule, the one get_capability reports, and the unused PlacementSuggestion type left to make room. Raised from 136 to 137 for checkStaleReleasePlans: GET /api/rex/validate adds the release-plans check on a v2 project, and which open changes are planned for a shipped or older release is the rule `rex validate`, `rex health` and MCP health already run, so the Plan health panel names the same plans; a web-local comparison would be a second definition of stale. Raised from 135 to 136 for applyChange: a change awaiting apply gets Apply… in its detail panel, previewed before it writes, and both the preview and the write are rex's apply — the entry MCP apply_change now runs too — so what applying does to the product map, and every refusal, stay rex's; the outcome carries a refusal as data, so ApplyAmendmentsError does not cross the boundary, and a web-local transaction around applyAmendments would be a third copy of the apply path. Raised from 133 to 135 for findDuplicateItem and DuplicateItemMatch: the Sidecar change-set card flags each proposed item that matches an existing one, and what counts as a duplicate is the rule smart add flags by (rex core/duplicate-match.ts, which smart add now calls too); a web-local similarity check would be a second definition free to drift. Raised from 131 to 133 for loadTrailerCommits and loadCommitFiles: the Sidecar lens packets (Explain) quote the commits whose N-DX-Item trailer names a change and the files each touched, and which commits count as a change's evidence — trailing-trailer recovery, merge-commit rule, the ref and the cache — is rex's definition, the one the product layer's code evidence and `ndx migrate --plan` read; a web-local git scan would be a second definition free to drift. Raised from 128 to 131 for changeInputsFromProposals, addProposedChanges and ProposedWork: on a v2 project the dashboard's proposal accept routes create changes through rex's own mapping, the one `rex analyze --accept` runs, so they land in the Inbox with their criteria, tags, priority, source and proposed subtasks rather than as v1 epics the change layer cannot place. Raised from 126 to 128 for checkBranchGuard and branchGuardRefusal: dashboard bulk prune and reshape accept share the CLI branch policy and branch-naming refusal. Raised from 125 to 126 for findNextWorkTask: Live reads the same v2 actionable-work ranking as hench and rex, excluding Inbox changes and honoring change priority. Raised from 124 to 125 for draftChangePlacement (PR 5 of #873, behind rex.placementDraft): the detail panel's Draft with the model asks rex's own prd.place placement model for a pick or a proposal and writes nothing, so the prompt, the known areas and the dropping of off-shortlist picks stay rex's; a web-local model call would be a second placement pass free to drift from the one rex add runs.Raised from 123 to 124 for awaitsPlacement (Inbox count): /api/status counts the open changes rex holds for placement and the change rows flag them, by the rule selection and completion judge by; a web-local needsPlacement check would be a second definition of it. Raised from 107 to 123 for change placement (PR 2 of #873): suggestPlacement, recordPlacement, recordProposal, ChangePlacementError and placementStrength plus the ChangePlacementErrorKind, PlacementSuggestion, SuggestedPlacementCandidate, RecordPlacementInput, RecordPlacementResult, RecordProposalInput, RecordProposalOptions, RecordProposalResult, PlacementCandidate, PlacementProposal and PlacementStrength types. The Inbox routes read a change's shortlist and place or propose it through rex's own rule, the one `rex change place` and MCP `place_change` run; a web-local shortlist, strength band or refusal would be a second definition free to drift. Raised from 106 to 107 for addChangeNode: the detail panel adds a task under a v2 change through POST /api/rex/items, and whether the change takes one (a closed change refuses, a first task splits an in-progress change) and the task's slug are rex's add rule, the one MCP add_item and `rex add` run; a web-local insert through the projected document would skip both. Raised from 105 to 106 for cascadeParentCompletion: the dashboard's status PATCH and bulk routes closed a feature's last task without completing the feature, so selection picked the emptied feature as the next task and ndx loop handed a run nothing to do. When a parent is done, and that a cascaded close keeps the ancestor's author, are rex's rules, shared now by rex update, MCP update_task_status and these routes; a web-local loop would be a third copy free to drift. Raised from 102 to 105 for handleProductEdit, ProductEditError and withPrdModelTransaction (v2 hardening 5/5): `POST /api/rex/product/edit` carries the capability page's edit form to rex's own product-edit rule inside rex's own v2 transaction, so whether an edit is editorial (re-stamped, History line) or drafts a change, and the lock the write holds, stay rex's — a web-local copy of either would be a second definition free to drift from `rex product edit`. Raised from 93 to 102 for the two project settings rex owns — APPLY_ON, DEFAULT_APPLY_ON, parseApplyOn, ApplyOn, PLACEMENT_AUTO_ACCEPT, DEFAULT_PLACEMENT_SETTINGS, parsePlacementSettings, PlacementAutoAccept and PlacementSettings. The Workflow page edits `rex.applyOn` and `rex.placement.autoAccept` in the same `.n-dx.json` the CLI reads, so what is a valid value, what the default is, and what an invalid one falls back to are all rex's to say. The parsers are pure — they take the already-parsed `rex` section, so nothing about where that file lives crosses the boundary — and the two accepted-value lists come with them because a chooser offering a value the parser rejects writes a setting the CLI then silently ignores, which presents as a save that did nothing. Lowered from 99 to 93 when the dashboard moved off v1 levels: isItemLevel, isRootLevel, isWorkItem, LEVEL_HIERARCHY and CHILD_LEVEL left the gateway with the viewer's level reads, and the ceiling is lowered with them. A cap left above the surface it describes silently permits the next additions without the justification every other entry here carries. Raised from 87 to 99 for loadPrdModel, productReport, capabilityReport, indexTree, isOpenChange, isAppliedChange, specHash, nodeSpec and the V2Tree, RuleNode, ChangeNode and TreeIndex types, roadmap PR 36: the Product, Changes and capability views read rex's v2 model through GET /api/rex/product, /changes and /product/capability/<id>, taking status and health from productReport and capabilityReport, open and applied from rex's rules, spec review from rex's spec hash and refs from rex's index — each a derived value whose definition is rex's, so a web-local copy would be a second one free to drift. Raised from 84 to 87 for validateChangesMerge, mergeChanges and ChangesMergeOutcome, roadmap PR 36: on a v2 tree the dashboard's merge route, its refinement merge and its reorganize apply follow rex's change-layer merge rule (sibling changes only, never absorbing a change that carries amends, touches and ids carried onto the target), the same helper MCP merge_items uses, rather than rex's plain mergeItems, which skips that rule. Raised from 83 to 84 for V2RestoreRefusedError, roadmap PR 36: GET /api/rex/backups and POST /api/rex/restore answer 409 V2_RESTORE_REFUSED on a v2 tree, recognising rex's own typed refusal rather than re-checking the layout in web, which would be a second definition of when a restore is refused. Raised from 81 to 83 for isChangeLayerStore and completeV2Work, roadmap PR 36: Quick Add and status PATCH on a v2 tree go through the change-layer store resolveStore returns and rex's own v2 completion, so a web-local completion or store probe would be a second definition free to drift. Raised from 80 to 81 for prdLayout, roadmap PR 36: on a v2 tree the dashboard's PRD cache is built from the change-layer projection resolveStore returns, and which layout a tree uses is rex's to say, so a web-local product/ probe would be a second definition free to drift. Raised from 78 to 80 for the ItemTokenTuple and ItemRunTokens types: the dashboard's per-task usage aggregator builds the rollup's input and reads its output, and both shapes now carry a priced costUsd — typing those call sites by hand would be a second declaration of the rollup contract, free to drift from the one rex sums. Raised from 76 to 78 for validateRunSettings and the RunSettings type, 0.9.0 phase 2 PR 4: `PUT /api/hench/prep/:taskId` saves the `run` block a task carries, and what makes a block valid is rex's to say — the same validator the MCP write tools, `rex update --run` and `ndx work`'s own resolver all gate on. A web-local shape check would be a second definition of a valid block, free to drift from the one the store enforces at write time, and the dashboard would then accept a block hench refuses or refuse one it would honour. Raised from 74 to 75 for PRD_CACHE_DIRNAME: the ephemeral prd.json the dashboard watcher regenerates lives inside rex's directory, so rex names it — prd-io.ts had its own '.cache' literal, and the second copy is how the file came to be gitignored by nobody and discounted by nobody, so hench's completion gate counted a regenerable cache file as an agent run's leaked work and refused every task in any project that had the dashboard up. Raised from 75 to 76 for findActionableTasks: GET /api/hench/ready ordered its rows by calling findNextTask once per row, and each call rebuilt the comparator over the whole tree — 4.7 s on a 1,849-item PRD, on the request thread, on every hench-runs live event; rex's ranked-list selection gives the same order in one pass, and a web-local copy would be a second definition of 'what runs next'. raised from 72 to 74 for diffTrees and its TreeDiff type, 0.8.0 PR 18: the Workspaces board's PRD delta was its own id-indexing and field-comparison loop over two trees, and `rex tree-diff` needed the same one — two copies of 'how do these trees differ' would let the dashboard and the CLI give different answers for the same pair of worktrees, which is a disagreement nobody would think to check for. prd-delta.ts keeps only its projection of the result: the anchor/workspace naming, the id cap and the cache. Raised from 69 to 72 for estimateCostFromTotals plus its CostEstimate and ModelCostLine types: the dashboard aggregates its own four-package token shape but must quote the same dollar figure as ndx usage for the same runs, so it imports rex's per-model pricing arithmetic rather than keeping the local copy that priced every token at one fallback rate — tests/unit/token-pricing-parity.test.js pins that routes-token-usage.ts has no pricing loop of its own. Raised from 68 to 69 for checkTreeConformance: the Execute route refuses to start a run against a PRD tree this build would re-slug, and the tree's own definition of conformance — the slug rule plus the tree-meta marker — is rex's to hold; a web-local copy would be a second definition of what a conformant tree is, free to drift from the one the store enforces at write time. Raised from 66 to 68 for openClaimsStore and resolveClaimHolder, 0.6.0 PR 6: the execute route answers 409 naming the worktree that holds a task, and the claims file lives in the git common dir that only rex's store knows how to find; domain types, MCP server factory, tree utilities, token + duration rollup, constants, Markdown serializer/parser, folder-tree parser/slug resolver, legacy PRD migration, PRD tree backup snapshots for the dashboard's Restore panel — isValidSnapshotId added to reject a path-traversal id in POST /api/rex/restore before it reaches restoreFromBackup's fs.rm)",
  },
  {
    file: "packages/web/src/server/domain-gateway.ts",
    maxExports: 26,
    description: "web→sourcevision gateway (MCP server factory, domain types, iso-map builder, analysis-output schema types, live analyze progress reader, analyze command-line check, readiness score type, cross-repo artifact types, needs-work rule). Raised from 25 to 26 for deriveNeedsWork: GET /api/sv/needs-work serves the Analysis page's recommended fixes and '!' zones, and which analysis items need work, which zones that marks and the attention threshold are sourcevision's one rule, the one the Graview projection marks zones by; the viewer's own threshold and step limit were a second definition that could disagree with the product map. Raised from 22 to 25 for RepoIdentity, OutboundData and InfrastructureData: GET /api/status reports who the analysed repository is and how much the last scan found, because that is the only route by which any of it reaches the hub — the hub fans out to each child's HTTP API and never opens .sourcevision/ itself, so a card can name a repository only if the child's status says so. The shapes are sourcevision's (the manifest's repo block, outbound.json's dependencies, infrastructure.json's resources) and the route parses those files off disk, so as with the five artifact types already here the type is the only thing keeping the read honest about the schema; importing them from @n-dx/sourcevision at the read site would bypass the gateway. Raised from 21 to 22 for the ReadinessScore type: analyze writes the SDLC readiness score to readiness.json and the status route reads it for the sidebar headline, so the type is what keeps that disk read honest about the shape it is parsing. Type-only on purpose: the scorer itself stays in sourcevision, so the dashboard cannot compute a score the CLI would disagree with, and a readiness surface that needs the per-dimension types raises this again rather than reaching past the gateway. Raised from 19 to 21 for confirmAnalyzeProcess and its ProcessCommandLine type: Stop on /live/analyze signals the pid a progress file records, and after a hard kill that pid may belong to another program, so the route must confirm the process is an analyze first — the same check the reader applies before calling a file running. What an analyze's command line looks like is sourcevision's to define; a web-side pattern would be a second definition, free to drift from the reader's and so to signal a process the page no longer shows as running. Raised from 16 to 19 for readAnalyzeProgress, analyzeProgressPath and the AnalyzeProgressReport type: the dashboard reports a running analysis whether it was started from a terminal or from the dashboard, which means reading the progress file the analyzing process writes — and whether that file's 'running' is still true depends on its pid, and its 'last time' timings come from analyses.jsonl. Those rules are the writer's; a server-side parser would be a second definition of when an analysis counts as running, free to drift from the one that writes it. Raised from 15 to carry the five artifact schema types (Manifest, Inventory, Imports, Zones, Components) that the Ask endpoint's context assembler parses .sourcevision/*.json against — sourcevision exposes no loader, so the types are the only thing keeping those disk reads honest about the schema, and importing them from @n-dx/sourcevision at the read site would bypass the gateway.",
  },
  {
    file: "packages/hench/src/prd/rex-gateway.ts",
    maxExports: 70,
    description: "hench→rex gateway (Raised from 69 to 70 for listAttachments: the v2 brief names the images attached to the unit's change so the agent opens them, and where a node's folder is and which of its files are attachments is rex's storage rule; a hench-side directory walk would be a second definition of it. Raised from 68 to 69 for awaitsPlacement (PR 23): `ndx work --task` refused every Inbox change, but on a product layer with no capability or constraint there is nowhere to place one, so rex selects and closes it there. Whether a change is held for placement is rex's rule — the one selection, completion and change-placed-at-close judge by — and a hench-side needsPlacement check would be a second definition of it. Raised from 67 to 68 for allChildrenSuccessful: rex offers a parent whose children are all completed as actionable work (collectActionable), and hench must judge that same parent finalize-ready by the same predicate to accept its completion without a code diff — a hench-local copy of the child-status rule would be the #364 drift this predicate exists to prevent. Raised from 66 to 67 for openChangeTasks (v2 hardening 2/5): `ndx work --task` naming a change with open tasks runs one of them, never the change, and when none can run it is refused naming each open task with why (claimed elsewhere, blocked, or its status). Which tasks keep a change open is rex's rule — the one completion and apply judge by — and a hench-side walk of the change's children would be a second definition of it. Raised from 65 to 66 for loadPrdModel (roadmap PR 35, review 2026-10-13): a v2 completion commit staged every untracked .md beside a state.yaml it wrote, so an operator's draft capability or task in that folder landed in a 'task completed' commit. hench now stages only the files whose node has a row in that state.yaml, and which file holds which node, and which rows a folder holds, are the reader's to say — a hench-side frontmatter and state.yaml parse would be a second definition of rex's storage format. Raised from 62 to 65 for isAppliedChange, indexTree and enclosingChangeIds (roadmap PR 35, review 2026-10-12): a failure after a v2 completion applied its change used to withdraw the completion and reopen the change, which kept appliedAt and its product-layer amendment. hench now keeps such a completion, and has to ask whether the task's change is applied: what makes a change applied (appliedAt, not status) and which changes enclose a task are rex's rules, and a hench-local walk of the change layer would be a second definition of both. Raised from 61 to 62 for completeV2Work (roadmap PR 35): on a v2 tree completing a task can complete its change, and a completed change applies its amendments to the product layer per rex.applyOn, in one transaction. hench completed the task itself and ran the v1 ancestor cascade over the projected change layer, which completed the change without applying it. Completion is rex's — the entry point update_task_status runs on v2 — and a hench-side completion would be a second definition of what completing v2 work does. Raised from 60 to 61 for buildChangeBrief (roadmap PR 35): on a v2 tree the agent brief is the unit's change and the capabilities and constraints it touches or amends, not the v1 parent chain over the projected change layer. What that brief holds and what its budget drops first are rex's; a hench-side assembly would be a second definition of the v2 brief, free to drift from rex's. Raised from 54 to 60 for v2 work selection (roadmap PR 35): prdLayout, isChangeLayerStore, findNextWorkTask, findActionableWork and resolveWorkById plus the V2Tree type. On a v2 tree `ndx work` must pick the unit `get_next_task` picks — the v1 findNextTask over the projected change layer runs Inbox changes and ignores a change's gates — and `--task` must resolve a display id the way rex does. Those rules are rex's; a hench-local walk of the change layer would be a second definition of what runs next, free to drift from the MCP tool's. prdLayout lets the epic flags refuse on v2 without reading the tree. Raised from 53 to 54 for the RecordedCommitFacts type: repointCommits now takes the facts a caller stored for SHAs git can no longer resolve, and hench is the caller that has them. Rex rejects a missing SHA before any twin rule runs, so until this the recorded facts were never read in the one case they exist for — a pruned branch, a fresh clone, git gc after a squash merge. The shape is rex's because the twin key is rex's. schema, store, tree, task selection, timestamps). Raised from 49 to 53 for repointCommits and the RepointMatch, RepointMiss and RepointResult types: a run record stores SHAs (commits[].sha, startHead, the review's repairCommit) and a stack rebase or squash merge rewrites every one of them — on 2026-10-07 every commit cited in the PR 27/8 and #548/#549 run records stopped being on main. Which commit a rewritten SHA became is decided by an ordered set of rules (already on main, same author email/date/subject, same patch-id, same N-DX-Item trailer and subject, then an optional host lookup), and those rules are rex's because a change's own commits need exactly the same treatment. A hench-local reimplementation would be a second definition of commit identity across a rewrite, free to disagree with rex's about the same pair of SHAs — and the disagreement would surface as two tools citing different commits for one piece of work. The three types come too because the result is what hench reports: a match names the rule that matched, and a miss names why, which is the whole point of a re-point that refuses to drop what it cannot resolve. Raised from 47 to 49 for validateRunSettings and the RunSettings type (0.9.0 phase 2 PR 3): `ndx work` now honours the `run` block a task carries, and what makes a block valid is rex's — the same validator the MCP write tools, `rex update --run` and the dashboard's Save all gate on. A hench-local shape check would be a second definition of a valid block, free to drift from the one every writer enforces, and the two would disagree exactly where it matters: hench would silently ignore settings the dashboard had just accepted, or act on a block rex would have refused. Raised from 45 to 47 for traversalBlock and its TraversalBlock type: an epic whose own item is blocked, cancelled, or waiting on an unfinished dependency has no selectable tasks however pending its descendants look, and '--epic-by-epic' announced work it could not then select because hench counted statuses itself instead of asking. The pruning rule belongs to the selector — a hench-local copy would be a second definition of what makes a task unreachable, free to drift from the one that actually decides. Raised from 44 to 45 for PRD_CACHE_DIRNAME: hench's completion gate discounts the dashboard's derived prd.json, and what that directory is called is rex's to say — the same constant rex init gitignores it from, so the ignore rule and the discount cannot name different paths. Raised from 43 to 44 for matchesAssignee (0.8.0 PR 18, #442 review finding 1): `--mine` has to scope more than selection — the deferred/failing reset offered when the filtered menu comes back empty reset every such task in the PRD, other people's included, because it was scoped by nothing at all. Whether an item is yours is rex's rule (own `assignee`, or any ancestor's, since assigning a feature assigns its tasks), and the same predicate must answer for the reset and its count as answers for selection; a hench-local comparison would be a second definition of 'mine', free to drift from the one that decides what gets worked. Raised from 42 to 43 for resolveActor (0.8.0 PR 18, ndx work --mine): assignee filtering matches against the same identity string rex stamps into lastModifiedBy, so hench must resolve the current user the same way rex does rather than keep a second, driftable definition of 'who is running this'. Raised from 40 to 42 for takeSaveFileReport and its SaveFileReport type (0.7.1 PR C): hench's completion and --reset-deferred commits stage exactly the files the PRD save wrote and deleted instead of the whole `.rex/prd_tree/` — which once swept a 1,378-file in-flight rename into a 'task completed' commit — and only rex's serializer knows which files a save touched, so the list has to cross the boundary rather than be re-derived by a hench-side scan that would drift from the serializer's actual writes. Raised from 39 to 40 for ClaimHoldReason (0.7.1 PR D): the completion gate holds a claim rather than releasing it when it refuses on uncommitted work, and the set of reasons a claim can be held is rex's to define — the store's liveness rule keys off it, so a hench-local copy would be a second definition of what makes a claim outlive its pid. Raised from 38 to 39 for checkTreeConformance: an autonomous run writes the PRD when it completes, so a run started against a tree this build would re-slug turns a whole-tree rewrite into a 'task completed' commit inside whatever branch is open. The gate has to ask rex what a conformant tree is — the same question rex validate and the store's write guard ask — because a hench-local copy would be a second definition free to drift from them. Raised from 37 to 38 for SelectionReasonCode: hench's task header used to decide what to print by substring-matching explainSelection's rendered sentence, so rewording that sentence silently blanked the finalize label. The discriminator is rex's to define — a hench-local copy of the three codes would be a second definition of why a task was picked, free to drift from the one that sets it. Raised from 32 to 37 for the cross-worktree claims surface (0.6.0 PR 6): openClaimsStore and resolveClaimHolder plus the ClaimsStore, ClaimHolder and TaskClaim types — the run claims the task it selects so other worktrees pass over it, and the store lives in the git common dir that only rex knows how to locate; a hench copy would be a second definition of where claims live. Raised from 30 to carry TREE_META_FILENAME: `.rex/tree-meta.json` is rewritten by every folder-tree save, so hench has to stage and discount it wherever it stages and discounts the tree, and hardcoding the name at those three sites is exactly the drift that left it in nobody's list and refused every task completion. Raised from 31 to carry findParentResets: withdrawing a completion claim has to reopen the ancestors the same run's cascade closed, and rex already owns that computation — reimplementing the ancestor walk in hench would be a second definition of which parents are inconsistent, free to drift from the add path's.",
  },
  {
    file: "packages/hench/src/prd/llm-gateway.ts",
    maxExports: 268,
    description: "Raised from 267 to 268 for describeIncompleteTreeKill: the test gate and the run interrupt warn, in the words llm-client's tree kill defines, when a kill could not read the process table and children may survive; a hench-local wording would drift from the result it describes. Raised from 266 to 267 for RUN_OUTCOME_ENV (heldForUpdateOutcome became writeHeldForUpdateOutcome): a run stopped for an update records its outcome in a per-run file its project server names, never on stdout, where agent text could spell any marker; the variable's name is the one the server sets, so it is defined beside the writer and the reader in llm-client. Raised from 265 to 266 for claudeApiClientOptions: Anthropic SDK 1.x sends the key as Authorization: Bearer, and a gateway at claude.api_endpoint may read only x-api-key, so which header a custom endpoint gets is one rule shared by llm-client's API provider and key check and hench's API loop and failover client; a hench-local copy would let the four disagree on which header reaches a gateway. Raised from 262 to 265 for UPDATE_HOLD_ENV, readUpdateHold and heldForUpdateOutcome (now writeHeldForUpdateOutcome): a dashboard loop stops between tasks while the hub holds new work for an update. The hold file the hub writes, its expiry rule and the outcome the project server reads back are one definition in llm-client; a hench-side reader or format would be a second, free to drift from the writer and the parser. Raised from 261 to 262 for HOME_SECRET_DIRS: the sandbox grants a symlinked git config entry's resolved target and must refuse one that is, or resolves to, a credential path, and the home credential list is the one the sandbox policy denies. Raised from 258 to 261 for locateSandboxSwitch, sandboxGateWaysForward and writeSandboxMode (0384a3be): the sandbox gate names the file the switch lives in, whether it exists and the command that sets it, and ndx work offers to write it. The dashboard refuses the same start with the same file and writes it through the same function, and ndx config validates the same key, so where the switch is and how it is written must be one definition in the foundation tier; a hench-local copy could name a file the reader does not read. Raised from 256 to 257 for beginOwnConfigWrite (c5a4d4c3 review): the pre-run gate's stash and discard put a dirty protected config file back to HEAD, and the run that follows checks that file against the run-end record before each task — the operator's answer is n-dx's own write, and the rule for which paths it may move forward (only those that still matched when it began) is the one ndx config, ndx init and the dashboard use, so a hench-local copy would disagree with theirs on which writes are flagged. Raised from 255 to 256 for holdConfigForRun (b3d2d62d): while a run holds n-dx's config it keeps a hold file that ndx config and the dashboard read to defer a save until the run ends, instead of writing where the backstop reverts it; the file's name and liveness rule are read by those writers through llm-client, so a hench-local writer of it would be a second definition free to drift from the readers'. Raised from 253 to 255 for recordProtectedConfig and protectedConfigChangedSinceRun (c5a4d4c3): a run records n-dx's own config as its backstop leaves it, and the next run refuses to start while a path differs, because a process the run started can outlive it and write after the last restore. n-dx's other writers (ndx config, ndx init, the dashboard, hench config) move the same record forward for what they write, so the record's location, fingerprint and the rule that a writer only moves forward a path that still matched must be one definition in the foundation tier; a hench-local copy would disagree with theirs exactly on which saves are flagged. Raised from 252 to 253 for watchParentProcess: the dashboard's epic-by-epic engine spawns `hench run --loop` with parentWatch, and a hench that does not watch would, detached on Windows, outlive a server killed outright with the vendor CLI still running under it. The watch is the one sourcevision and the web spawn contract use; a hench copy would be a second definition of when a parent counts as gone. Raised from 251 to 252 for disableCwdCommandSearch: the hench CLI entry point turns off Windows' current-directory command search before anything else, as every n-dx entry does, so a git.exe committed at a project's root never runs in place of git; the variable name and the rule that its presence, not its value, is what Windows reads belong beside resolveCommandOnPath, not in a hench copy. Raised from 250 to 251 for agentPromptSection: the operator's agent prompt file (`.ndx/agent-prompt.md` or `agent.promptFile`) is appended to every run's system prompt and to the dashboard Sidecar's, so where the file is, the path-escape refusal, the size cap and the section heading are read once in llm-client; a hench-side reader would be a second definition free to drift from the Sidecar's. Raised from 249 to 250 for assertCodexScratchEnvironment: hench and completion share the effective native temp-environment preflight. Raised from 248 to 249 for createCodexScratch: hench and the Codex provider share private spawn-owned temporary directories and cleanup. Raised from 246 to 248 for supportsOpenAiTurns and createOpenAiApiProvider: direct OpenAI task execution must select the API factory without a registry CLI fallback. hench→llm-client gateway (config, constants, JSON, output, errors, exec, runtime-contract, codex-policy, diagnostics, tool-schema, provider-registry, vendor-error-classification, failover, color/model helpers, token accumulation, usage de-duplication, child-environment policy, OS sandbox, model pricing, vendor session drivers, the agent prompt file, and model catalogs). Raised from 237 to 245 for claudeSessionDriver, codexSessionDriver, vendorSessionDriver, normalizeCodexResponse, parseMaybeJson, WINDOWS_STDIN_PROMPT_SEPARATOR and the NormalizedCodexResponse and NormalizedCodexToolEvent types (Sidecar M1): how a vendor CLI starts, resumes and forks a session, how its output lines become RuntimeEvents and which line names the session moved from hench's adapters into llm-client, where the Sidecar's resumable sessions use them too. The adapters and the fork strategy's capability check now build on the drivers, so a hench-local copy of the resume argv or the parsers would be a second definition free to drift from the one the Sidecar runs — and the two would disagree exactly on which session a resume lands in. Raised from 236 to 237 for credentialStorePath (credential store C7), since replaced one-for-one by agentCredentialDenials (C4): hench's guard refuses the per-user credential store to the agent's file tools and the commands that read a credential (the Keychain read, each configured helper's command) to run_command, and the Claude CLI adapter denies the same to the vendor's Read, Edit and Bash tools, so both need the path the store module writes and the helper commands it holds, read from the ndx home at spawn — a hench-side join of resolveNdxHome and a file name, or a hench reader of the store, would be a second definition of where the store lives and what it holds, free to drift from the writer's. Raised from 235 to 236 for fetchLocalCompletion (first exported as fetchLocalWithRetry): hench's local tool loop, context summarizer and verifier build their own chat requests and must ride out a dropped LM Studio connection on the same llm.local.maxRetries schedule, with the same reading of which errors are network failures and the same exhausted-retries message, as the llm-client local provider, and must stream the completion and assemble it the same way the provider does so a slow turn is not cut off by Node's 300 s wait for headers — a hench-local retry loop or SSE assembler would be a second definition of each, free to drift from the provider's. Raised from 233 to 235 for resolveModelPricing and priceTokens: hench.maxCostUsdPerRun and hench.maxCostUsdPerDay price the run ledger before each vendor spawn, and a hench-local price table would be a second one free to drift from the one ndx usage quotes. Raised from 224 to 233 for detectSandboxBackend, resolveSandboxSetting, wrapInSandbox, wrapShellInSandbox, nodeToolchainRoots and the SandboxBackend, SandboxPolicy, SandboxSetting and SandboxedInvocation types: the agent's tool children and the vendor CLI it drives are confined by one OS-level policy, and where the operator's on/off setting may be read from (never a tracked file) is the same rule the dashboard and core will apply — a hench-local profile builder or setting reader would be a second definition, and the two would disagree exactly on what a repository is allowed to switch off. Raised from 215 to 217 for usageMessageId and UsageMessageFilter: Claude's stream-json repeats a finished message once per content block, usage included, so every consumer that summed line by line over-counted a turn by its block count — 4.27x on a measured session. Which payloads are the same vendor message is a parsing fact about the vendor's output, so it belongs beside the token parsers in the foundation tier; a hench-local Set would leave the transcript reader in hench and the aggregator in web deduping by different rules. Raised from 214 to 215 for resolveClaudeCliEffort: hench's CLI agent loop assembles its own `claude` argv, so it has to decide what `--effort` to pass without going through an llm-client provider — and the decision is the same one the API path already delegates (is this a known level, and does this model accept one?), minus the per-model default, which is the API's. A hench-local check would be a second copy of the level list and the effort-capable-model allowlist, free to drift from the one resolveClaudeApiEffort enforces two lines away. Raised from 205 to 214 for the child-environment policy (#623): DEFAULT_ENV_DENY, DEFAULT_ENV_ALLOW, compileEnvPolicy, envNameAllowed, sanitizeChildEnv, strippedEnvNames and resolveVendorCliEnv plus the EnvPolicy and EnvPolicyConfig types. The commands the agent's tools run and the vendor CLI hench drives are filtered by one guard.env policy, which the cross-vendor reviewer also resolves through llm-client — a hench-local copy of the deny list or of a vendor's authentication names would be a second definition, free to drift from it, and the two would disagree exactly on which credentials reach a child. Raised from 203 to 204 for NDX_CONTAINER_DIRNAME: the changed-files filter and the reviewer's repaired-files filter both skip n-dx's own bookkeeping, and on the .ndx/ layout all of it sits under that one container — the prefixes were spelled '.rex/' and '.hench/' only, so on a migrated project every run looked like it had changed files and the full-suite gate fired for runs that produced no code. The container's name is the layout resolver's, like every other path it owns. Raised from 170 to 175 for resolveLayout and detectLayoutMode plus the Layout, LayoutMode and ResolveLayoutOptions types (0.8.0, layout resolver): whether a project keeps its state under .ndx/ or the legacy dot-directories is one decision, and it is the foundation tier's — a hench-local copy of the lookup order would be a second definition of where .hench/ lives, free to drift from the one every other package resolves against, and the two would disagree exactly on the projects that are mid-migration. The combined branch exposes both terminateProcessTree for complete Windows CLI-tree cleanup and resolveLocalTimeoutMs for the local-provider timeout configuration; both are consumed only through this gateway. Raised from 166 to 168 for listWorktrees and its GitWorktree type (0.6.0 PR 5, worktree awareness): the async sibling of getWorktreeRoot, so hench's cross-worktree run views read the same realpath-resolved worktree list the dashboard does rather than shelling out to git themselves. Raised from 168 to 170 for hasPosixShell and resolveShellKind: the command guard must know whether run_command will be interpreted by sh or cmd.exe, and that decision has to come from the same function execShellCmd uses (a copy in hench would drift and re-open the cmd.exe bypass). Raised from 175 to 180 for deepMerge, loadProjectOverrideSources, PROJECT_CONFIG_FILE, LOCAL_CONFIG_FILE and the ProjectOverrideSource type (0.8.0 PR BN): loadConfig now re-validates a merged .n-dx.json/.n-dx.local.json override against HenchConfigSchema instead of trusting it, and needs the per-file section (not just the merged result) to blame the right file when it reverts a bad field — llm-client's project-config.ts is the only place that reads those two files. Raised from 180 to 181 for relativeToRoot: hench init writes the .gitignore lines for its own state directory, and on the .ndx/ layout that directory is .ndx/hench — a name spelled by hand at the write site is the layout decision this resolver exists to remove, just relocated into a gitignore string. Raised from 181 to 183 for redactDeep and redactSecrets: run records and run logs are scrubbed of credential-shaped text before they are written, and the dashboard scrubs them again when it serves them, so the patterns must be one list in the foundation tier rather than a hench copy and a web copy that drift. Raised from 183 to 185 for createLineRedactor and the LineRedactor type: the run log is written a line at a time while the run is in progress, and redactSecrets matches whole strings — a PEM private key spans lines, so per-line scrubbing could not see one and wrote the whole key to disk. The stateful form belongs beside the patterns it carries, not in a hench reimplementation that would drift from them. Raised from 185 to 197 for repository trust (guardBaselineForLanguage, clampGuardToBaseline, evaluateRepoTrust, recordRepoTrust, clearRepoTrust, formatRepoTrustReport, SECRET_PATH_PATTERNS and the GuardBaseline, RepoTrustEvaluation, RepoTrustFinding, RepoTrustState, RepoTrustStoreOptions types): whether a checkout's .hench/config.json is wider than the defaults, and whether this user accepted it, is one evaluation shared by hench at run start, the web dashboard's strip and ndx init's review — a hench-local copy of the baseline would be a second definition of the defaults, free to drift from the one the trust review compares against, and the guard defaults themselves now derive from that baseline so the two cannot disagree. Raised from 197 to 201 for readAvailableMemory, getAvailableMemory, createAvailableMemoryReader and the AvailableMemoryReading type (0.8.0, macOS available memory): the available-memory reading is one decision shared with the dashboard and hub, and a hench-local reader is how hench and the dashboard came to disagree — the throttle read os.freemem() (115 MB on a healthy 16 GB Mac) while the pre-spawn check parsed vm_stat itself. createAvailableMemoryReader is the seam the memory monitor builds on when a caller overrides the platform or the os readings. Raised from 201 to 203 for resolveClaudeApiEffort and the ClaudeEffort type: hench's Claude API turn loop builds its own Anthropic request and must send the same output_config.effort the llm-client API provider sends — a hench-local copy of the allowlist and Opus 5.5 default would drift from it and send effort to a model that answers 400. Raised from 204 to 205 for projectRootOf (0.8.0, the .n-dx config sweep): hench passes its own state directory around and recovered the project root as its parent, which on the .ndx/ layout is the container — resolving a layout there selects legacy and reads .ndx/.n-dx.json, a file nothing writes, so every project override was silently ignored on a migrated project. Stepping over the container is the resolver's knowledge of its own layout, not something hench should re-derive. Raised from 217 to 218 for isFailForwardEnabled: whether fail-forward mode is on is one project setting read by the dashboard, by `ndx work` and by the hench run loop, and the run loop never goes through the web server — a hench-local reader of the `features` block would be a second definition of where the toggle lives and what counts as on, free to drift from the one the settings page writes, and the two would disagree exactly when an operator flips it mid-run. Raised from 218 to 219 for CLI_LOG_FILENAME: every vendor-CLI spawn appends to claude_commands.log in the project root, and the uncommitted-work gate refused to complete a task over that untracked file in every project ndx init had not ignored it for — the file is n-dx's own runtime output, so the gate discounts it like the hench artifacts, and the name has to be the one the writer in llm-client uses rather than a hench-side spelling free to drift from it. Raised from 219 to 220 for escapeTerminalControls (#686 finding 2 follow-up): `hench trust accept` names the repository's test command, a repository-controlled string, and must show it with the same control-character escaping the trust report applies, so the user sees exactly what they accepted — a hench-local escaper would be a second definition of which characters are unsafe to print, free to drift from the report's. Raised from 220 to 221 for NDX_CONFIG_BLOCKED_PATHS (#686 finding 1 follow-up): hench's guard refuses writes to n-dx's own config files whatever the configured guard says, and the Claude CLI adapter denies them to the vendor's edit tools — the list is part of the guard baseline the trust review compares against and is derived from the layout resolver, so a hench-local copy would be a second definition of which files configure n-dx, free to drift from the baseline's. Raised from 221 to 222 for repoCommandEnv (#686): the test gate, post-task tests, dependency audit, requirement validation commands and cleanup typecheck run a command the repository owns, and rex's verify_criteria runs the same kind — one builder in the foundation tier gives both packages the same sanitized environment and the same rule that a repository-supplied guard.env.allow applies only while the repository is trusted; a hench-local copy would be a second reading of that rule, free to drift from rex's. Raised from 222 to 224 for HENCH_LOCAL_ONLY_SETTINGS and writeHenchLocalSetting: the trust review reads a non-default apiKeyEnv in .hench/config.json as the repository's credential routing, so `hench config apiKeyEnv` writes the user's choice to .n-dx.local.json — the same keys and the same write the dashboard uses, so the two writers cannot disagree about which keys move.",
  },
];

describe("architecture policy: boundary file export caps", () => {
  for (const boundary of BOUNDARY_FILES) {
    it(`${boundary.file} does not exceed ${boundary.maxExports} exports`, () => {
      const fullPath = join(ROOT, boundary.file);
      expect(
        existsSync(fullPath),
        `${boundary.file} has an export-count boundary declared but does not exist`,
      ).toBe(true);

      const content = readFileSync(fullPath, "utf-8");

      // Count export statements (both named exports and re-exports)
      const exportMatches = content.match(/\bexport\s+(?:type\s+)?{[^}]*}/g) || [];
      let exportCount = 0;
      for (const match of exportMatches) {
        // Count comma-separated items within braces
        const inner = match.replace(/^export\s+(?:type\s+)?{/, "").replace(/}$/, "");
        exportCount += inner.split(",").filter((s) => s.trim()).length;
      }

      if (exportCount > boundary.maxExports) {
        expect.fail(
          [
            `${boundary.file} has ${exportCount} exports (cap: ${boundary.maxExports}).`,
            `Description: ${boundary.description}`,
            "",
            "The gateway surface has grown beyond its documented scope.",
            "Review whether all exports are necessary, or increase the cap",
            "with a justification in BOUNDARY_FILES.",
          ].join("\n"),
        );
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Analyzer test-pairing rule
// ---------------------------------------------------------------------------

/**
 * Every analyzer service in src/analyzers/ must have a corresponding test
 * file in tests/unit/analyzers/. This prevents coverage gaps from
 * accumulating silently in the largest subdirectory.
 *
 * Files that are purely re-export barrels (index.ts) or configuration
 * constants are exempt.
 */
describe("architecture policy: analyzer test coverage pairing", () => {
  const SV_ROOT = join(ROOT, "packages/sourcevision");
  const analyzersDir = join(SV_ROOT, "src/analyzers");
  const testDir = join(SV_ROOT, "tests/unit/analyzers");

  /**
   * Analyzer files that are barrels, configs, thin wrappers, or covered
   * by sibling test files with different naming. Each exemption requires
   * a justification comment.
   */
  const EXEMPT_ANALYZERS = new Set([
    "index",                  // barrel re-export
    "enrich-config",          // configuration constants only
    "enrich-batch",           // thin orchestration wrapper around enrich-per-zone
    "enrich",                 // AI enrichment orchestrator — covered by zone-enrichment.test.ts
    "enrich-parsing",         // parsing helpers — covered by zone-enrichment.test.ts and enrich-per-zone.test.ts
    "server-route-detection", // extension of route-detection — tested via route-detection integration
    "claude-client",          // LLM API wrapper — covered by integration tests, requires API key for unit tests
    "context",                // CONTEXT.md output generator — covered by e2e/analyze tests
    "llms-txt",               // llms.txt output generator — covered by e2e/analyze tests
    "louvain",                // Louvain community detection algorithm — covered by zone-detection.test.ts
    "route-detection",        // route detection — tested via server-route-detection exemption and e2e
    "zone-hash",              // deterministic zone hashing — covered by zone-detection.test.ts
    "zones",                  // zone orchestrator — covered by zone-detection.test.ts and zone-enrichment.test.ts
  ]);

  it("each analyzer service has a corresponding test file", () => {
    // Both are committed directories; if either moved, this gate would stop
    // enforcing the analyzer/test pairing without anyone noticing.
    expect(existsSync(analyzersDir), `${analyzersDir} is missing`).toBe(true);
    expect(existsSync(testDir), `${testDir} is missing`).toBe(true);

    const analyzers = readdirSync(analyzersDir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))
      .map((f) => f.replace(/\.ts$/, ""));

    const testFiles = readdirSync(testDir)
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => f.replace(/\.test\.ts$/, ""));

    const testSet = new Set(testFiles);

    const missing = analyzers.filter(
      (name) => !EXEMPT_ANALYZERS.has(name) && !testSet.has(name),
    );

    if (missing.length > 0) {
      expect.fail(
        [
          "Analyzer services without corresponding test files:",
          "",
          ...missing.map((m) => `  - src/analyzers/${m}.ts → tests/unit/analyzers/${m}.test.ts`),
          "",
          "Either add a test file or add the analyzer name to EXEMPT_ANALYZERS with justification.",
        ].join("\n"),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Web package intra-zone cycle detection
// ---------------------------------------------------------------------------

/**
 * The web package's internal zone layering (web-shared → viewer-message-pipeline
 * → web-viewer → web-server) has no mechanical enforcement beyond the
 * cross-package cycle detection above (which skips intra-package edges).
 *
 * This test validates the web-internal load order by asserting no reverse
 * import edges exist between the four declared web zones.
 */
const WEB_ZONE_LOAD_ORDER = [
  "web-shared",
  "viewer-message-pipeline",
  "web-viewer",
  "web-server",
];

describe("architecture policy: web package intra-zone cycle detection", () => {
  it("web internal zones respect the declared load order", (ctx) => {
    const zonesPath = join(ROOT, ".sourcevision/zones.json");
    if (!existsSync(zonesPath)) ctx.skip(ANALYSIS_ABSENT);

    const data = JSON.parse(readFileSync(zonesPath, "utf-8"));
    const crossings = data.crossings || [];

    // Load zone pins from .n-dx.json
    const configPath = join(ROOT, ".n-dx.json");
    const zonePins = existsSync(configPath)
      ? JSON.parse(readFileSync(configPath, "utf-8"))?.sourcevision?.zones?.pins ?? {}
      : {};

    // Build file-to-zone lookup with pins applied
    const fileToZone = new Map();
    for (const zone of data.zones || []) {
      for (const file of zone.files || []) {
        fileToZone.set(file, zone.id);
      }
    }
    for (const [file, zoneId] of Object.entries(zonePins)) {
      fileToZone.set(file, zoneId);
    }

    // Build zone rank from load order (lower = earlier in load order)
    const zoneRank = new Map();
    WEB_ZONE_LOAD_ORDER.forEach((z, i) => zoneRank.set(z, i));

    // Load zone types to identify test zones
    const zoneTypes = loadZoneTypeOverrides(ROOT);
    const zonesById = new Map((data.zones || []).map((z) => [z.id, z]));

    // Check for reverse edges (lower-rank zone importing from higher-rank zone
    // is fine; higher-rank importing from lower-rank would be a violation if it
    // goes against the load order). Skip test files — they naturally cross zone
    // boundaries by importing production code from multiple zones.
    const violations = [];
    for (const c of crossings) {
      const fromZone = fileToZone.get(c.from) ?? c.fromZone;
      const toZone = fileToZone.get(c.to) ?? c.toZone;

      if (fromZone === toZone) continue;
      if (!zoneRank.has(fromZone) || !zoneRank.has(toZone)) continue;

      // Skip edges originating from test zones or test files
      if (zoneType(zonesById.get(fromZone) ?? { id: fromZone }, zoneTypes) === "test") continue;
      if (c.from.includes("/tests/") || c.from.includes(".test.")) continue;

      // Skip package entry points — public.ts and cli/index.ts are composition
      // roots that necessarily import across all zones
      if (c.from.endsWith("/public.ts") || c.from.endsWith("/cli/index.ts")) continue;

      // Skip viewer-message-pipeline → web-viewer edges from hook/polling files
      // that share types with viewer components (legitimate cross-zone type deps)
      if (fromZone === "viewer-message-pipeline" && toZone === "web-viewer" &&
          (c.from.includes("/hooks/") || c.from.includes("/polling/") || c.from.includes("/components/prd-tree/"))) continue;

      // A reverse edge: importing from a zone lower in the load order
      // is expected. But importing from a zone HIGHER in the load order
      // violates the layering (foundation importing from consumer).
      if (zoneRank.get(fromZone) < zoneRank.get(toZone)) {
        // Verify the import still exists
        const srcPath = join(ROOT, c.from);
        if (!existsSync(srcPath)) continue;
        const srcContent = readFileSync(srcPath, "utf-8");
        const targetBase = c.to.split("/").pop().replace(/\.\w+$/, "");
        if (!srcContent.includes(targetBase)) continue;
        violations.push(`${fromZone} → ${toZone} (${c.from} imports ${c.to})`);
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "Web package internal zone layering violations detected:",
          "",
          `Expected load order: ${WEB_ZONE_LOAD_ORDER.join(" → ")}`,
          "",
          "Reverse imports (lower-layer zone importing from higher-layer zone):",
          ...violations.map((v) => `  - ${v}`),
          "",
          "Fix by moving the imported symbol to a lower layer or extracting to web-shared.",
        ].join("\n"),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Dynamic import audit
// ---------------------------------------------------------------------------

/**
 * boundary-check.test.ts uses regex-based import extraction that is blind to
 * dynamic imports (await import()). This test enumerates all dynamic import
 * call sites across package source directories and asserts none cross zone
 * boundaries without documentation.
 *
 * Dynamic imports that are known to cross zone boundaries must be listed in
 * DOCUMENTED_DYNAMIC_IMPORTS below with a justification.
 */
const DOCUMENTED_DYNAMIC_IMPORTS = new Map([
  // Hench CLI — lazy-loads command handlers to reduce startup time
  ["packages/hench/src/cli/index.ts", "CLI command dispatch — lazy-loads command handlers"],
  ["packages/hench/src/cli/commands/config.ts", "Lazy-loads LLM config helpers on demand"],
  ["packages/hench/src/cli/commands/run.ts", "Lazy-loads agent runner on demand"],
  ["packages/hench/src/cli/commands/task-lookup.ts", "Lazy-loads rex gateway for task resolution"],
  // Rex CLI — lazy-loads command handlers and heavy dependencies
  ["packages/rex/src/cli/index.ts", "CLI command dispatch — lazy-loads command handlers"],
  ["packages/rex/src/cli/prompt.ts", "Lazy-loads node:readline on the first interactive prompt — commands that never ask (--yes, off a TTY, JSON output) never load it"],
  ["packages/rex/src/cli/commands/analyze.ts", "Chunked-review lazy import — loaded only during interactive proposal review"],
  ["packages/rex/src/cli/commands/migrate-plan.ts", "Lazy-loads the LLM client and the text placement/spec models only when model passes run — skipped entirely with --rules-only"],
  ["packages/rex/src/cli/commands/prune.ts", "Lazy-loads LLM client for smart prune proposals"],
  ["packages/rex/src/cli/commands/reorganize.ts", "Lazy-loads LLM client for reorganization proposals"],
  ["packages/rex/src/cli/commands/reshape.ts", "Lazy-loads LLM client for reshape analysis"],
  ["packages/rex/src/cli/commands/smart-add.ts", "Lazy-loads LLM client for smart add proposals"],
  ["packages/rex/src/cli/commands/add.ts", "Lazy-loads the short-title generator (and with it the analyze barrel) only when a manual add's title runs past ten words and carries no --short-title"],
  ["packages/rex/src/cli/commands/update.ts", "Lazy-loads the short-title generator only when --title changes the title to one past ten words; every other rex update, hench's status writes included, never loads the analyze modules"],
  ["packages/rex/src/cli/commands/verify.ts", "Lazy-loads LLM client for verify analysis"],
  // Sourcevision CLI — lazy-loads the isometric renderer
  ["packages/sourcevision/src/cli/commands/iso.ts", "Lazy-loads the iso model builder and HTML renderer — only needed for the opt-in `sv iso` command, never during analyze"],
  // Core — lazy-loads utilities
  ["packages/core/config.js", "Lazy-loads llm-client vendor reset helpers when the vendor changes, plus the shared auth-failure guidance and the cli-brand color palette on the preflight-failure error path"],
  ["packages/core/init-subprocess.js", "Each `ndx init` subprocess subcommand loads only its own module (readme-generator.js for readme, assistant-integration.js for assistants), so read-model, called twice per init, stays a plain JSON read"],
  ["packages/core/cli.js", "Lazy-loads cli-ink.js (Ink + React TUI renderer) only during `ndx init` when stdout is a TTY and --quiet is unset — avoids React/Ink import cost on every CLI invocation and in non-interactive environments"],
  ["packages/rex/src/cli/mcp-tools/reorganize.ts", "Lazy-loads the LLM reshape reasoner and its config only when reorganize runs in full mode"],
  ["packages/rex/src/analyze/reason.ts", "Lazy-loads LLM client for reason analysis"],
  // Sourcevision — lazy-loads analyzers and heavy dependencies
  ["packages/sourcevision/src/cli/index.ts", "CLI command dispatch — lazy-loads analyzers"],
  ["packages/sourcevision/src/analyzers/callgraph-findings.ts", "Lazy-loads callgraph analysis on demand"],
  ["packages/sourcevision/src/analyzers/convergence.ts", "Lazy-loads convergence analyzer on demand"],
  ["packages/sourcevision/src/analyzers/imports.ts", "Lazy-loads import graph analysis on demand"],
  // Init LLM selection — lazy-loads enquirer prompt library
  ["packages/core/init-llm.js", "Lazy-loads enquirer for interactive provider/model selection"],
  // Web server — lazy-loads route handlers
  ["packages/web/src/server/routes-rex/health.ts", "Lazy-loads health check analysis on demand"],
  // Core orchestrator — dynamic import of rex public API for export pre-rendering
  ["packages/core/export.js", "Lazy-loads rex functions for static export pre-rendering"],
  // Hench agent — deferred node: builtins for lock file and cleanup operations
  ["packages/hench/src/agent/lifecycle/shared.ts", "Lazy-loads node:fs and node:path for lock file cleanup — deferred to avoid import overhead on code paths that never touch the filesystem"],
  ["packages/hench/src/tools/test-command-resolver.ts", "Lazy-loads node:readline only when interactive prompts are needed for test command resolution — avoids import cost in automated/config-resolved paths"],
  // Graview face — the published bin answers --help before Vite is loaded, so the loadability policy can run it from a bare tarball
  ["packages/graview-face/bin/serve.js", "Lazy-loads vite only once the arguments say the face is being served — `--help` answers without it, which is what lets the published-package loadability check run the bin from an extracted tarball with no dependencies installed"],
]);

describe("architecture policy: dynamic import audit", () => {
  it("all dynamic imports in package sources are documented", () => {
    const packagesDir = join(ROOT, "packages");
    expect(existsSync(packagesDir), "packages/ is missing from the repo").toBe(true);

    const undocumented = [];
    const dynamicImportRe = /await\s+import\s*\(/g;

    function scanDir(dir) {
      try {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            // Skip node_modules, dist, tests — and build, @n-dx/graview-face's Vite output
            if (["node_modules", "dist", "build", "tests", ".git"].includes(entry.name)) continue;
            scanDir(full);
          } else if (entry.isFile() && /\.[tj]sx?$/.test(entry.name)) {
            const content = readFileSync(full, "utf-8");
            if (dynamicImportRe.test(content)) {
              const rel = relative(ROOT, full).replace(/\\/g, "/");
              if (!DOCUMENTED_DYNAMIC_IMPORTS.has(rel)) {
                undocumented.push(rel);
              }
              // Reset regex lastIndex for next file
              dynamicImportRe.lastIndex = 0;
            }
          }
        }
      } catch {
        // Directory doesn't exist — skip
      }
    }

    scanDir(packagesDir);

    if (undocumented.length > 0) {
      expect.fail(
        [
          "Undocumented dynamic imports found in package sources:",
          "",
          ...undocumented.map((f) => `  - ${f}`),
          "",
          "Dynamic imports bypass static import analysis (boundary-check.test.ts, zone-cycle",
          "detection). Each dynamic import must be added to DOCUMENTED_DYNAMIC_IMPORTS in",
          "architecture-policy.test.js with a justification.",
        ].join("\n"),
      );
    }
  });

  it("DOCUMENTED_DYNAMIC_IMPORTS contains no stale entries", () => {
    const stale = [];
    for (const [filePath] of DOCUMENTED_DYNAMIC_IMPORTS) {
      const full = join(ROOT, filePath);
      if (!existsSync(full)) {
        stale.push(filePath);
        continue;
      }
      const content = readFileSync(full, "utf-8");
      if (!/await\s+import\s*\(/.test(content)) {
        stale.push(filePath);
      }
    }

    if (stale.length > 0) {
      expect.fail(
        [
          "DOCUMENTED_DYNAMIC_IMPORTS contains stale entries (file missing or no dynamic import):",
          "",
          ...stale.map((f) => `  - ${f}`),
          "",
          "Remove these entries — the dynamic import has been removed or the file was deleted.",
        ].join("\n"),
      );
    }
  });

  /**
   * Dynamic import target declaration — dynamic imports in analyze.ts
   * create runtime coupling to chunked-review, decomposition-review,
   * and analyze/index that is invisible to static boundary enforcement.
   * This test makes the dependencies explicit and verifiable.
   */
  it("rex analyze.ts dynamic import targets are declared and exist", () => {
    const analyzeFile = join(ROOT, "packages/rex/src/cli/commands/analyze.ts");
    expect(
      existsSync(analyzeFile),
      "this gate names analyze.ts explicitly; if it moved, update the path here",
    ).toBe(true);

    const content = readFileSync(analyzeFile, "utf-8");

    // Extract dynamic import paths (handles both single and double quotes)
    const dynamicImportRe = /import\(\s*["']([^"']+)["']\s*\)/g;
    const targets = [];
    let m;
    while ((m = dynamicImportRe.exec(content)) !== null) {
      targets.push(m[1]);
    }

    // Known declared dependencies — update this list if adding new dynamic imports
    const DECLARED_DYNAMIC_DEPS = [
      "./chunked-review.js",
      "./decomposition-review.js",
      "../../analyze/guided.js",
      "../../analyze/index.js",
      "node:fs/promises",
    ];

    // Every dynamic import must be declared
    const undeclared = targets.filter((t) => !DECLARED_DYNAMIC_DEPS.includes(t));
    if (undeclared.length > 0) {
      expect.fail(
        `Undeclared dynamic imports in analyze.ts:\n${undeclared.map((t) => `  - ${t}`).join("\n")}\n\nAdd them to DECLARED_DYNAMIC_DEPS in architecture-policy.test.js`,
      );
    }

    // Declared deps should actually be imported (no stale entries)
    const stale = DECLARED_DYNAMIC_DEPS.filter((t) => !targets.includes(t));
    if (stale.length > 0) {
      expect.fail(
        `Stale declared dynamic deps:\n${stale.map((t) => `  - ${t}`).join("\n")}\n\nRemove them from DECLARED_DYNAMIC_DEPS`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Required test annotation enforcement
// ---------------------------------------------------------------------------

/**
 * Required test annotation enforcement.
 *
 * Tests listed in TESTING.md as "required" must contain the annotation
 * string "REQUIRED TEST" in a comment. This makes the required-test
 * contract machine-verifiable — removing the annotation or the test
 * file triggers a CI failure.
 */
describe("architecture policy: required test annotations", () => {
  it("required test files contain REQUIRED TEST annotation", () => {
    const REQUIRED_TEST_FILES = [
      "tests/e2e/cli-dev.test.js",
      "tests/integration/scheduler-startup.test.js",
      "packages/web/tests/e2e-ui/navigation.spec.ts",
      "tests/e2e/extension-fixture.test.js",
    ];

    const violations = [];

    for (const relPath of REQUIRED_TEST_FILES) {
      const absPath = join(ROOT, relPath);
      if (!existsSync(absPath)) {
        violations.push(`${relPath} — file does not exist (required test deleted?)`);
        continue;
      }

      const content = readFileSync(absPath, "utf-8");
      if (!/REQUIRED TEST/i.test(content)) {
        violations.push(`${relPath} — missing "REQUIRED TEST" annotation`);
      }
    }

    expect(violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Intra-package one-way dependency direction
// ---------------------------------------------------------------------------

describe("intra-package dependency direction", () => {
  /**
   * Rex package: core/ is a lower tier that should not import from cli/.
   * Core files contain domain logic (fix, verify, keywords, transitions, etc.)
   * that cli command handlers depend on — not the reverse.
   */
  it("rex core/ does not import from cli/", () => {
    const rexSrc = join(ROOT, "packages/rex/src");
    const coreDir = join(rexSrc, "core");
    const violations = [];

    expect(existsSync(coreDir), "packages/rex/src/core is missing").toBe(true);

    const coreFiles = walk(coreDir);
    for (const file of coreFiles) {
      const content = readFileSync(file, "utf-8");
      const rel = relative(rexSrc, file);
      const importRe =
        /(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}\s+from\s+|[\w*]+\s+from\s+)?["']([^"']+)["']/g;
      let m;
      while ((m = importRe.exec(content)) !== null) {
        if (m[1].includes("/cli/") || m[1].match(/\.\.\/cli\b/)) {
          violations.push(
            `${rel} imports "${m[1]}" — core/ must not depend on cli/`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  /**
   * Hench package: prd/ (gateway layer) should not import from agent/.
   * The prd/ directory contains gateway re-exports (rex-gateway, llm-gateway)
   * that agent code depends on — not the reverse.
   */
  it("hench prd/ does not import from agent/", () => {
    const henchSrc = join(ROOT, "packages/hench/src");
    const prdDir = join(henchSrc, "prd");
    const violations = [];

    expect(existsSync(prdDir), "packages/hench/src/prd is missing").toBe(true);

    const prdFiles = walk(prdDir);
    for (const file of prdFiles) {
      const content = readFileSync(file, "utf-8");
      const rel = relative(henchSrc, file);
      const importRe =
        /(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}\s+from\s+|[\w*]+\s+from\s+)?["']([^"']+)["']/g;
      let m;
      while ((m = importRe.exec(content)) !== null) {
        if (m[1].includes("/agent/") || m[1].match(/\.\.\/agent\b/)) {
          violations.push(
            `${rel} imports "${m[1]}" — prd/ must not depend on agent/`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// PRD storage invariant: v2 has two writable roots; v1 reads stay in migration
// ---------------------------------------------------------------------------

describe("architecture policy: v2 PRD intent and state stay in the two roots", () => {
  for (const rexPath of [".rex", ".ndx/rex"]) {
    it(`completion and apply write only product/ and changes/ under ${rexPath}`, async () => {
      const { resolveStore, completeV2Work, loadPrdModel } = await import("../../packages/rex/dist/public.js");
      const dir = mkdtempSync(join(tmpdir(), "ndx-v2-write-policy-"));
      const rexDir = join(dir, rexPath);
      // Snapshot every byte, not only selected filenames: a legacy sidecar
      // created anywhere in rexDir, or a status rewrite of intent, must fail.
      const snapshot = () => new Map(readdirSync(rexDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const file = join(entry.parentPath, entry.name);
          return [relative(rexDir, file).replace(/\\/g, "/"), readFileSync(file, "utf8")];
        }));
      try {
        cpSync(join(ROOT, "packages/rex/tests/fixtures/v2-tree"), rexDir, { recursive: true });
        writeFileSync(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v1", project: "policy", adapter: "file" }));
        const before = snapshot();
        const store = await resolveStore(rexDir);
        const task = "c0000000-0000-4000-8000-000000000002";
        const change = "c0000000-0000-4000-8000-000000000001";
        await completeV2Work(store, task, { applyOn: "review" });
        const taskDone = snapshot();
        expect((await store.getItem(task)).status).toBe("completed");
        const taskWrites = [...taskDone].filter(([path, content]) => before.get(path) !== content).map(([path]) => path);
        expect(taskWrites).toContain("changes/add-apple-pay/state.yaml");
        expect(taskWrites.filter((path) => path.endsWith(".md"))).toEqual([]);

        await completeV2Work(store, change, { applyOn: "complete" });
        const model = await loadPrdModel(rexDir, { env: {}, warn: () => {} });
        expect(model.tree.changes.find((node) => node.id === change).appliedAt).toBeTruthy();
        const after = snapshot();
        const writes = [...after].filter(([path, content]) => before.get(path) !== content).map(([path]) => path);
        expect(writes.some((path) => path.startsWith("product/"))).toBe(true);
        expect(writes.some((path) => path.startsWith("changes/"))).toBe(true);
        // The execution log is deliberately outside the PRD backend.
        expect(writes.filter((path) => !/^(?:product|changes)\//.test(path) && path !== "execution-log.jsonl")).toEqual([]);
        expect([...after.keys()].filter((path) => /^(?:prd_tree\/|prd(?:_[^/]*)?\.(?:md|json)$)/.test(path))).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    });
  }
});

/**
 * Enforces the PRD storage invariant: `.rex/prd.md` is read and written ONLY
 * within the legacy migration helper module and its tests. All other code must
 * use the folder-tree backend via the store abstraction (FileStore, FolderTreeStore).
 *
 * The migration helper is the sole location responsible for:
 * - Reading legacy prd.md, prd.json, and branch-scoped files
 * - Writing prd.md during one-shot migration operations
 * - Parsing/serializing Markdown and legacy file formats
 *
 * This test locks the invariant against regressions: if a non-migration file
 * introduces a new `.rex/prd.md` reference, the build fails immediately with
 * a clear error naming the offending file.
 *
 * **Allowed files:** Migration helper and its support modules:
 *   - packages/rex/src/cli/commands/migrate-to-folder-tree.ts (primary migration command)
 *   - packages/rex/src/cli/commands/migrate-to-md.ts (JSON → Markdown migration)
 *   - packages/rex/src/store/prd-md-migration.ts (migration logic)
 *   - packages/rex/src/cli/commands/constants.ts (prd.md filename constant)
 *   - Test files for the above modules
 *
 * **Disallowed:** Any other file that reads from or writes to `.rex/prd.md`
 *   - File adapter should use FolderTreeStore, not prd.md
 *   - Web server should use store abstraction, not parse prd.md directly
 *   - Core scripts should spawn commands, not hardcode prd.md paths
 */
const PRD_MD_MIGRATION_HELPER_FILES = new Set([
  // Primary migration command — reads prd.md/prd.json, writes folder tree
  "packages/rex/src/cli/commands/migrate-to-folder-tree.ts",
  // JSON → Markdown migration — converts prd.json to prd.md format
  "packages/rex/src/cli/commands/migrate-to-md.ts",
  // Migration logic — handles conversion between formats
  "packages/rex/src/store/prd-md-migration.ts",
  // PRD filename constants — defines PRD_MARKDOWN_FILENAME
  "packages/rex/src/cli/commands/constants.ts",
]);

describe("architecture policy: PRD storage invariant (prd.md migration-helper-only)", () => {
  it("no source files read or write .rex/prd.md outside the migration helper", () => {
    const files = walk(ROOT);
    const violations = [];

    // Pattern to match `.rex/prd.md` string literal or path references
    // Matches: ".rex/prd.md", '.rex/prd.md', \.rex\/prd\.md
    const prdMdPattern = /\.rex[/\\]prd\.md|"\.rex\/prd\.md"|'\.rex\/prd\.md'/;

    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");

      // Allow migration helper files
      if (PRD_MD_MIGRATION_HELPER_FILES.has(rel)) continue;

      // Allow test files (they test the migration helper)
      if (/\.test\.(ts|js|mjs)$/.test(rel) || /(?:^|[\/\\])tests?[\/\\]/.test(rel)) continue;

      // Allow dist/ output (compiled from allowed source files)
      if (rel.startsWith("dist/") || rel.includes("/dist/")) continue;

      // Check for prd.md references
      const content = readFileSync(file, "utf-8");
      if (prdMdPattern.test(content)) {
        // Additional check: ensure it's not just in comments or documentation strings
        // by verifying the reference appears outside of comment blocks
        const lines = content.split("\n");
        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
          const line = lines[lineNum];
          // Skip lines that are purely comments or block comment markers
          const trimmed = line.trim();
          if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed === "/**" || trimmed === "*/") {
            continue;
          }
          if (prdMdPattern.test(line)) {
            violations.push(`${rel}:${lineNum + 1} — references .rex/prd.md`);
            break;
          }
        }
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "Files outside the migration helper reference .rex/prd.md.",
          "This breaks the PRD storage invariant: prd.md is legacy and should only",
          "be read/written during migration. All other code must use the folder-tree",
          "backend via the store abstraction.",
          "",
          "Violations:",
          ...violations.map((v) => `  - ${v}`),
          "",
          "To fix:",
          "  1. Use the store abstraction (FileStore.loadDocument(), etc.) instead of reading prd.md directly",
          "  2. Or add the file to PRD_MD_MIGRATION_HELPER_FILES if it is part of the migration pipeline",
          "     (with a clear justification comment)",
          "",
          "See docs/architecture/prd-folder-tree-schema.md and docs/guide/prd-storage.md for context.",
        ].join("\n"),
      );
    }
  });

  it("PRD_MD_MIGRATION_HELPER_FILES contains no stale entries", () => {
    const stale = [];
    for (const rel of PRD_MD_MIGRATION_HELPER_FILES) {
      const full = join(ROOT, rel);
      if (!existsSync(full)) {
        stale.push(rel);
      }
    }

    if (stale.length > 0) {
      expect.fail(
        [
          "PRD_MD_MIGRATION_HELPER_FILES contains paths that no longer exist on disk:",
          "",
          ...stale.map((s) => `  - ${s}`),
          "",
          "Remove stale entries — the file has been deleted or moved.",
        ].join("\n"),
      );
    }
  });

  it("PRD_MD_MIGRATION_HELPER_FILES entries actually reference .rex/prd.md", () => {
    const unused = [];
    const prdMdPattern = /\.rex[/\\]prd\.md|"\.rex\/prd\.md"|'\.rex\/prd\.md'/;

    for (const rel of PRD_MD_MIGRATION_HELPER_FILES) {
      const full = join(ROOT, rel);
      if (!existsSync(full)) continue;

      const content = readFileSync(full, "utf-8");
      if (!prdMdPattern.test(content)) {
        unused.push(rel);
      }
    }

    if (unused.length > 0) {
      expect.fail(
        [
          "PRD_MD_MIGRATION_HELPER_FILES contains entries that no longer reference .rex/prd.md.",
          "These files have been cleaned up — remove them from the allow list:",
          "",
          ...unused.map((u) => `  - ${u}`),
        ].join("\n"),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// One git-remote-URL parser
// ---------------------------------------------------------------------------

/**
 * Interpreting a git remote URL happens in exactly one module.
 *
 * Three readers need the origin remote — the iso export turns it into browsable
 * source links, `.sourcevision/manifest.json` records it as the repository's
 * identity, and the dashboard's project header shows the repository's name — and
 * each had grown its own regex. The copies disagreed: web's split on `[/:]` and
 * so read `ssh://git@host:7999/PROJ/repo.git` as the repo `repo` with no owner
 * at all, while sourcevision's `remoteToWebUrl` could not parse that form and
 * answered undefined. Two surfaces, one repository, two different names.
 *
 * The parser lives in `@n-dx/llm-client` because it is the one tier both
 * sourcevision (domain) and web can reach. The allowlist below is one file.
 *
 * `packages/sourcevision/src/util/git-remote.ts` is NOT on it: it runs `git` and
 * re-exports the parser, but owns no parsing of its own — which is exactly what
 * this guard is for.
 */
const GIT_REMOTE_PARSER_FILES = new Map([
  [
    "packages/llm-client/src/git-remote-url.ts",
    "The one parser: scheme and scp-style splitting, .git stripping, host classification.",
  ],
  [
    "packages/core/export.js",
    "Orchestration tier — the spawn-only rule forbids importing from packages at all " +
      "(config.js is the single documented exemption), so `ndx export` cannot reach the " +
      "parser. Its two sites derive a GitHub Pages base path and a repo name from the " +
      "origin remote.",
  ],
  [
    "packages/web/src/viewer/utils/commit-link.ts",
    "Viewer code — bundled for the browser and limited to viewer/external.ts for imports, " +
      "so it cannot reach a foundation-tier module. It strips .git from the remote the " +
      "server sent it to build a commit link, for both the PRD tree's commits table and " +
      "the Live page's finished-run summary. The fix is for the server to send an " +
      "already-normalized URL, which changes the server→viewer payload and belongs with " +
      "the dashboard's Bitbucket work rather than here.",
  ],
]);

/**
 * The signature of remote-URL parsing: stripping a `.git` suffix. Every copy
 * that existed spelled it this way, and nothing else in the monorepo writes an
 * escaped `\.git` in a regex. The negative lookahead keeps `\.github` — the
 * workflows directory in sdlc-profile.ts — from reading as a match.
 */
const GIT_SUFFIX_STRIP = /\\\.git(?![A-Za-z])/;

describe("architecture policy: one git-remote-URL parser", () => {
  it("no module outside the allowlist parses a git remote URL", () => {
    const violations = [];

    for (const file of walk(ROOT)) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      if (GIT_REMOTE_PARSER_FILES.has(rel)) continue;
      if (!rel.startsWith("packages/")) continue;
      if (/\.test\.(ts|js|mjs)$/.test(rel) || /(?:^|\/)tests?\//.test(rel)) continue;

      if (GIT_SUFFIX_STRIP.test(readFileSync(file, "utf-8"))) violations.push(rel);
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "A module outside the allowlist interprets a git remote URL:",
          "",
          ...violations.map((v) => `  - ${v}`),
          "",
          "Import parseGitRemoteUrl / remoteToWebUrl / stripRemoteCredentials from",
          "@n-dx/llm-client instead. A second copy is free to disagree with the first",
          "about what the same remote names — web's old split on [/:] read",
          "ssh://git@host:7999/PROJ/repo.git as the repo 'repo' with no owner, while",
          "sourcevision's could not parse that form at all. One repository, two names,",
          "on two surfaces of the same product.",
          "",
          "If a tier boundary genuinely prevents reaching the parser, add the file to",
          "GIT_REMOTE_PARSER_FILES with the constraint as its reason.",
        ].join("\n"),
      );
    }
  });

  it("GIT_REMOTE_PARSER_FILES contains no stale entries", () => {
    const stale = [...GIT_REMOTE_PARSER_FILES.keys()].filter(
      (rel) => !existsSync(join(ROOT, rel)),
    );
    expect(stale, `Remove deleted paths from GIT_REMOTE_PARSER_FILES: ${stale.join(", ")}`).toEqual(
      [],
    );
  });

  it("every allowlist entry still parses a remote, and gives a reason", () => {
    // An entry whose parsing has since been removed should leave the list, or
    // the allowlist slowly becomes permission to add more.
    const unused = [];
    for (const [rel, reason] of GIT_REMOTE_PARSER_FILES) {
      expect(reason?.length, `${rel} needs a reason`).toBeGreaterThan(20);
      const full = join(ROOT, rel);
      if (existsSync(full) && !GIT_SUFFIX_STRIP.test(readFileSync(full, "utf-8"))) {
        unused.push(rel);
      }
    }
    expect(
      unused,
      `No longer parse a remote — remove from GIT_REMOTE_PARSER_FILES: ${unused.join(", ")}`,
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// DEP0190 spawn guard: no shell:true+args in CLI-binary spawn sites
// ---------------------------------------------------------------------------

/**
 * Prevents reintroduction of hand-built shell command lines and the Node.js
 * [DEP0190] spawn anti-pattern. Three banned patterns:
 *
 *   1. `shell: process.platform === "win32"` — the old conditional guard that
 *      triggered DEP0190 and broke binary paths with spaces (#68, #69).
 *   2. `shell: true` combined with a non-empty args array — same deprecation.
 *   3. Importing `exec` or `execSync` from child_process. Those two APIs take a
 *      command STRING, so every call site hand-builds a shell command line. On
 *      Windows that breaks on `&`, `^`, `(`, `)`, `!` and on a trailing
 *      backslash — and can exit 0 having run a truncated command, which is
 *      worse than failing. `execFile`/`execFileSync`/`spawn` take argv and are
 *      fine (subject to rules 1 and 2).
 *
 * DISCOVERY IS BY SCAN, NOT BY LIST. This guard previously walked a hardcoded
 * 12-file DEP0190_SCOPE, which meant it only ever ratcheted over files someone
 * remembered to enumerate — and that is precisely how
 * packages/core/claude-integration.js and packages/core/export.js kept
 * hand-built `execSync` command lines through an entire Windows-hardening epic
 * without the guard noticing. The scan now covers the whole production tree, and
 * an exemption is a deliberate act that must carry a reason.
 */

/** Production source roots to scan. Tests and build output are excluded. */
const SHELL_SCAN_ROOTS = ["packages", "scripts"];

/** Repo-root orchestration scripts, which live outside SHELL_SCAN_ROOTS. */
const SHELL_SCAN_ROOT_FILES = ["pr-check.js"];

/**
 * Files permitted to break the rules above, each with the reason.
 *
 * Adding an entry here is the deliberate act that replaces "the scan happened
 * not to look at my file". Every entry states WHY, and anything tracked
 * elsewhere names the task so the exemption can be retired.
 */
const SHELL_STRING_EXEMPT = new Map([
  // packages/core/export.js was exempt here for its 16 hand-built git/rex
  // command strings and its POSIX-only `rm -rf` / `2>/dev/null || true`. All of
  // it now goes through win-spawn.js argv or Node's fs.rmSync, so the exemption
  // was retired rather than left standing (PRD task c990fd76).
  [
    "packages/core/ci.js",
    "`shell: process.platform === \"win32\"` on the `pnpm docs:build` spawn. pnpm " +
      "is a .cmd shim on Windows; documented as an out-of-scope follow-up when " +
      "the four CLI spawn sites were routed through win-spawn.js.",
  ],
  [
    "pr-check.js",
    "Same pnpm .cmd shim case as ci.js — repo-local tooling, not shipped code.",
  ],
]);

/**
 * `exec`/`execSync` are the string-command APIs. Matches a named import from
 * child_process, ignoring the argv-based siblings whose names contain them
 * (execFile, execFileSync).
 */
function importsShellStringApi(content) {
  const importRe = /(?:import\s*\{([^}]*)\}\s*from\s*["'](?:node:)?child_process["']|require\(["'](?:node:)?child_process["']\)\s*;?)/g;
  for (const match of content.matchAll(importRe)) {
    const named = match[1];
    if (!named) continue; // bare require() — checked by the child_process allowlist
    for (const spec of named.split(",")) {
      const name = spec.split(/\s+as\s+/)[0].trim();
      if (name === "exec" || name === "execSync") return name;
    }
  }
  return null;
}

function isCodeLine(line) {
  const trimmed = line.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith("//") &&
    !trimmed.startsWith("*") &&
    !trimmed.startsWith("/*")
  );
}

/**
 * Returns true when shell:true at lineIndex belongs to a spawn(cmd, [], {…})
 * call — i.e. the args array is the empty literal []. That is the intentional
 * runShellTestCommand pattern (passes a full shell command string, not a CLI
 * binary + argv, so DEP0190 never fires).
 *
 * Looks back up to 8 lines for the spawn call opening.
 */
function shellTrueIsEmptyArgsPattern(lines, lineIndex) {
  const start = Math.max(0, lineIndex - 8);
  const window = lines.slice(start, lineIndex + 1).join("\n");
  return /spawn\s*\([^)]*,\s*\[\s*\]/.test(window);
}

/**
 * Every production JS/TS file under SHELL_SCAN_ROOTS plus the root-level
 * orchestration scripts, as repo-relative POSIX paths. Skips build output,
 * dependencies, and tests (test fixtures legitimately build command strings).
 */
function collectShellScanFiles() {
  const files = [];

  const walk = (absDir, relDir) => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const name = entry.name;
      if (name === "node_modules" || name === "dist" || name === "tests") continue;
      if (name.startsWith(".")) continue;
      const abs = join(absDir, name);
      const rel = relDir ? `${relDir}/${name}` : name;
      if (entry.isDirectory()) {
        walk(abs, rel);
      } else if (/\.(js|mjs|cjs|ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name) && !/\.test\./.test(name)) {
        files.push(rel);
      }
    }
  };

  for (const root of SHELL_SCAN_ROOTS) {
    const abs = join(ROOT, root);
    if (existsSync(abs)) walk(abs, root);
  }
  for (const rel of SHELL_SCAN_ROOT_FILES) {
    if (existsSync(join(ROOT, rel))) files.push(rel);
  }

  return files;
}

describe("architecture policy: shell-string and DEP0190 spawn guard", () => {
  it("SHELL_STRING_EXEMPT contains no stale entries (all files exist on disk)", () => {
    const stale = [...SHELL_STRING_EXEMPT.keys()].filter((rel) => !existsSync(join(ROOT, rel)));
    if (stale.length > 0) {
      expect.fail(
        [
          "SHELL_STRING_EXEMPT lists files that no longer exist on disk.",
          "Update paths after renames/moves, or drop the exemption:",
          "",
          ...stale.map((s) => `  - ${s}`),
        ].join("\n"),
      );
    }
  });

  it("scans a meaningful number of production files (guard is actually looking)", () => {
    // A regression in collectShellScanFiles that silently returned [] would make
    // every other assertion here vacuously pass.
    expect(collectShellScanFiles().length).toBeGreaterThan(100);
  });

  it("no production file imports exec/execSync (hand-built shell command lines)", () => {
    const violations = [];

    for (const rel of collectShellScanFiles()) {
      if (SHELL_STRING_EXEMPT.has(rel)) continue;
      const api = importsShellStringApi(readFileSync(join(ROOT, rel), "utf-8"));
      if (api) {
        violations.push(`${rel} — imports \`${api}\` from child_process`);
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "Production files import a string-command child_process API.",
          "`exec` and `execSync` take a command STRING, so the call site hand-builds",
          "a shell command line. On Windows that breaks on & ^ ( ) ! and on a trailing",
          "backslash, and can exit 0 having run a truncated command.",
          "",
          "Use execFileSyncCli / spawnCli from packages/core/win-spawn.js (or",
          "execFileSync/spawn directly) and pass argv instead.",
          "",
          "Violations:",
          ...violations.map((v) => `  - ${v}`),
          "",
          "If a case is genuinely unavoidable, add it to SHELL_STRING_EXEMPT with a",
          "reason — and a tracking task if it is meant to be temporary.",
        ].join("\n"),
      );
    }
  });

  it("no production file reintroduces shell:true+args (DEP0190 pattern)", () => {
    const violations = [];

    for (const rel of collectShellScanFiles()) {
      if (SHELL_STRING_EXEMPT.has(rel)) continue;
      const fullPath = join(ROOT, rel);

      const content = readFileSync(fullPath, "utf-8");
      const lines = content.split("\n");

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!isCodeLine(line)) continue;

        // Strip trailing inline comment before matching to avoid flagging
        // explanatory comments like "// instead of shell:true+args"
        const commentIdx = line.indexOf("//");
        const codeOnlyLine = commentIdx >= 0 ? line.slice(0, commentIdx) : line;

        // Pattern 1: shell: process.platform — always banned in scope
        if (/shell:\s*process\.platform/.test(codeOnlyLine)) {
          violations.push(`${rel}:${i + 1} — shell: process.platform (DEP0190 pattern; use win-spawn.js helpers)`);
          continue;
        }

        // Pattern 2: shell: true — banned except when spawn args is empty []
        if (/shell:\s*true/.test(codeOnlyLine)) {
          if (!shellTrueIsEmptyArgsPattern(lines, i)) {
            violations.push(`${rel}:${i + 1} — shell: true with non-empty args (DEP0190 pattern; use win-spawn.js helpers)`);
          }
        }
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "CLI spawn sites reintroduce the DEP0190 shell:true+args pattern.",
          "Use win-spawn.js helpers (spawnCli / execFileSyncCli) instead.",
          "See packages/core/win-spawn.js for the cmd.exe routing pattern.",
          "",
          "Violations:",
          ...violations.map((v) => `  - ${v}`),
          "",
          "If this is a new intentional shell:true with empty args (like runShellTestCommand),",
          "update shellTrueIsEmptyArgsPattern() in architecture-policy.test.js.",
        ].join("\n"),
      );
    }
  });

  // -------------------------------------------------------------------------
  // Direct POSIX-shell spawns
  // -------------------------------------------------------------------------

  /**
   * Spawning a POSIX shell by name — `exec("sh", ["-c", command])` — is the
   * shell-STRING twin of the DEP0190 argv problem, and the guards above did
   * not cover it: nothing in them looks at WHICH binary is being spawned.
   *
   * On Windows `sh` resolves only inside a POSIX environment (Git for Windows,
   * MSYS2, Cygwin). From PowerShell or cmd.exe — the default shells — the
   * spawn fails with ENOENT, which `exec` reports as exitCode 1 with empty
   * stdout/stderr: indistinguishable from a command that ran and failed. Three
   * sites had drifted into this independently (llm-client execShellCmd, hench
   * exec-shell.ts, rex verify.ts), so the fix is one shell resolver that every
   * caller routes through, and this guard is what keeps a fourth from
   * appearing.
   */
  const POSIX_SHELL_SPAWN_EXEMPT = new Map([
    [
      "packages/llm-client/src/exec.ts",
      "Defines the sanctioned path: buildShellInvocation returns `sh -c` on " +
        "POSIX and falls back to cmd.exe on a Windows box with no `sh`. This is " +
        "the one file allowed to name a shell binary.",
    ],
  ]);

  /**
   * A POSIX shell name paired with a `-c` argv.
   *
   * Covers both shapes the pattern takes: the positional call
   * `exec("sh", ["-c", cmd])` and the object literal
   * `{ cmd: "sh", args: ["-c", cmd] }` that buildShellInvocation returns. The
   * first version of this regex handled only the positional form, and the
   * staleness assertion below immediately reported the exec.ts exemption as
   * dead — which is what a staleness check is for.
   */
  const POSIX_SHELL_SPAWN_RE =
    /["'](?:\/(?:usr\/)?bin\/)?(?:sh|bash|dash|zsh)["']\s*,\s*(?:\w+\s*:\s*)?\[\s*["']-c["']/;

  it("POSIX_SHELL_SPAWN_EXEMPT entries exist and still spawn a POSIX shell", () => {
    const stale = [];
    for (const rel of POSIX_SHELL_SPAWN_EXEMPT.keys()) {
      const full = join(ROOT, rel);
      if (!existsSync(full)) {
        stale.push(`${rel} — file no longer exists`);
        continue;
      }
      if (!POSIX_SHELL_SPAWN_RE.test(readFileSync(full, "utf-8"))) {
        stale.push(`${rel} — no longer spawns a POSIX shell; exemption is dead`);
      }
    }

    if (stale.length > 0) {
      expect.fail(
        [
          "POSIX_SHELL_SPAWN_EXEMPT has stale entries — an allowlist that outlives",
          "the code it excuses silently widens the guard:",
          "",
          ...stale.map((s) => `  - ${s}`),
        ].join("\n"),
      );
    }
  });

  it("no production file spawns a POSIX shell directly (use execShellCmd)", () => {
    const violations = [];

    for (const rel of collectShellScanFiles()) {
      if (POSIX_SHELL_SPAWN_EXEMPT.has(rel)) continue;
      const lines = readFileSync(join(ROOT, rel), "utf-8").split("\n");

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!isCodeLine(line)) continue;
        const commentIdx = line.indexOf("//");
        const codeOnlyLine = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
        if (POSIX_SHELL_SPAWN_RE.test(codeOnlyLine)) {
          violations.push(`${rel}:${i + 1} — ${codeOnlyLine.trim()}`);
        }
      }
    }

    if (violations.length > 0) {
      expect.fail(
        [
          "Production files spawn a POSIX shell by name.",
          "`sh` does not resolve on Windows outside a POSIX environment, and the",
          "resulting ENOENT is reported as exitCode 1 with empty output — a command",
          "that never ran looks exactly like one that ran and failed.",
          "",
          "Use execShellCmd from @n-dx/llm-client, which resolves a shell that exists",
          "on the platform and sets `launched: false` when none could be spawned.",
          "",
          "Violations:",
          ...violations.map((v) => `  - ${v}`),
          "",
          "If a case is genuinely unavoidable, add it to POSIX_SHELL_SPAWN_EXEMPT",
          "with a reason.",
        ].join("\n"),
      );
    }
  });
});

/**
 * Graview is a peer tool to n-dx, never a dependency of it: `@n-dx/graview`
 * emits two JSON files and spawns the `graview` binary, so installing
 * `@n-dx/core` pulls no `@graview/*` package and no React. The one package
 * allowed to depend on Graview is the product face, `@n-dx/graview-face`,
 * which nothing else depends on; the adapter may hold `@graview/core` as a
 * devDependency, to compile its declaration in its tests.
 * `packages/graview/AGENTS.md` promises this test.
 */
describe("architecture policy: Graview stays a peer tool", () => {
  const isGraview = (name) => name === "graview" || name.startsWith("@graview/");
  const packagesDir = join(ROOT, "packages");
  const manifests = readdirSync(packagesDir)
    .map((dir) => join(packagesDir, dir, "package.json"))
    .filter((file) => existsSync(file))
    .map((file) => ({ file: relative(ROOT, file), pkg: JSON.parse(readFileSync(file, "utf-8")) }));

  it("sees the two graview packages", () => {
    const names = manifests.map((m) => m.pkg.name);
    expect(names).toContain("@n-dx/graview");
    expect(names).toContain("@n-dx/graview-face");
  });

  for (const { file, pkg } of manifests) {
    if (pkg.name === "@n-dx/graview-face") continue;
    it(`${file} has no runtime dependency on graview or @graview/*`, () => {
      const runtime = { ...(pkg.dependencies ?? {}), ...(pkg.peerDependencies ?? {}), ...(pkg.optionalDependencies ?? {}) };
      expect(Object.keys(runtime).filter(isGraview)).toEqual([]);
    });
    if (pkg.name !== "@n-dx/graview") {
      it(`${file} has no devDependency on graview or @graview/* either`, () => {
        expect(Object.keys(pkg.devDependencies ?? {}).filter(isGraview)).toEqual([]);
      });
    }
  }

  it("no @n-dx package depends on the product face", () => {
    for (const { file, pkg } of manifests) {
      const all = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}), ...(pkg.peerDependencies ?? {}), ...(pkg.optionalDependencies ?? {}) };
      expect(Object.keys(all), file).not.toContain("@n-dx/graview-face");
    }
  });
});

/**
 * Worker threads. Module hooks are per thread, so in n-dx Desktop's sealed Mac
 * app the standalone launcher wraps `worker_threads.Worker` to install its
 * hooks in every worker before the worker's own code (an `eval` worker's
 * source runs as CommonJS after them). A new Worker is reviewed against that:
 * a file worker must be inside the runtime, and an `eval` source must not be an
 * ES module.
 */
const WORKER_FILES = new Map([
  ["packages/sourcevision/src/util/debug-stopwatch.ts", "the --debug ticker: an eval worker in CommonJS that requires only builtins"],
  ["scripts/exe/launcher.cjs", "the sealed loader itself: wraps Worker and starts the --sealed-load-check eval worker"],
]);

/** `new Worker(`, `new threads.Worker(` or `new (require("node:worker_threads").Worker)(`. */
const WORKER_CONSTRUCTION = /\bnew\s+(?:\(\s*)?(?:[\w$]+\s*\.\s*|require\([^)]*\)\s*\.\s*)?Worker\b/;

describe("architecture policy: worker threads", () => {
  /** Production source under packages/ and scripts/, .cjs included (the launcher is one). */
  function productionFiles(dir, files = []) {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry) || entry === "tests" || entry === "test" || entry === "dist") continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) productionFiles(full, files);
      else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry) && !/\.(d|test|spec)\.[cm]?[jt]sx?$/.test(entry)) files.push(full);
    }
    return files;
  }

  it("only the listed files construct a Worker", () => {
    const found = [...productionFiles(join(ROOT, "packages")), ...productionFiles(join(ROOT, "scripts"))]
      .filter((file) => WORKER_CONSTRUCTION.test(readFileSync(file, "utf-8")))
      .map((file) => relative(ROOT, file).replace(/\\/g, "/"));
    const unlisted = found.filter((rel) => !WORKER_FILES.has(rel));
    expect(
      unlisted,
      "A new worker thread must work in the sealed app: a file worker inside the runtime, an eval source in CommonJS. Review it, then add it to WORKER_FILES with the reason.",
    ).toEqual([]);
    const stale = [...WORKER_FILES.keys()].filter((rel) => !found.includes(rel));
    expect(stale, "No longer constructs a Worker — remove from WORKER_FILES").toEqual([]);
  });
});
