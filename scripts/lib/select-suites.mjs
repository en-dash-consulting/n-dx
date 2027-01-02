/**
 * Pure suite selection for scripts/run-all-tests.mjs.
 *
 * No git, no fs: callers pass the changed-file list and the workspace manifests
 * and get back which suites to run and why. Keeping it pure is what makes the
 * rules testable without running a suite.
 *
 * Suites are named by short label: `root`, the labels that run part of it
 * (root shards and subsets), plus each package's directory name.
 */

export const ROOT_LABEL = "root";

/**
 * Label of the static root policy tests that read package sources and tests.
 * `root` includes them, so the two are never run together.
 */
export const ROOT_POLICY_LABEL = "root-policy";

/**
 * Label of the root tests that compare a package source against a checked-in
 * artifact generated from it, or against a copy of it kept in another package.
 * Also a subset of `root`.
 */
export const ROOT_DRIFT_LABEL = "root-drift";

/**
 * Label of the root tests that parse a documentation page (the README, the
 * guide, the CLI/UI gap page) and fail when it disagrees with the code. Also a
 * subset of `root`.
 */
export const ROOT_DOCS_LABEL = "root-docs";

/**
 * The root tests that police package sources and tests (spawn-only, gateways,
 * shell/wall-clock/layout inventories, obfuscation, integration-tier growth).
 * About 2 s together. A package-only change still has to run them: without them
 * only CI catches a violation. A unit test fails if a listed file is missing.
 */
export const ROOT_POLICY_TEST_FILES = [
  "tests/e2e/architecture-policy.test.js",
  "tests/e2e/domain-isolation.test.js",
  "tests/e2e/shell-spawn-inventory-policy.test.js",
  "tests/e2e/wall-clock-inventory-policy.test.js",
  "tests/e2e/layout-literal-policy.test.js",
  "tests/e2e/obfuscated-code-policy.test.js",
  // Reads the gateway paths out of hench/src and web/src, so renaming a gateway
  // breaks it from a package-source change alone. 0.2 s.
  "tests/e2e/integration-coverage-policy.test.js",
  // Scans every production spawn for windowsHide; a new spawn in any package
  // source is exactly what breaks it. 0.1 s.
  "tests/e2e/windows-hide-policy.test.js",
  // Reads every package's vitest config and package.json; a package that
  // gains an llm-client dependency breaks it from a package change alone.
  "tests/e2e/credential-isolation-setup-policy.test.js",
  // Checks tests/unit-tier-register.md's rows against the unit test files;
  // deleting or renaming a registered unit test breaks it. 0.1 s.
  "tests/e2e/unit-tier-register-policy.test.js",
  // Scans every caller of POST /api/trust/accept for the digest of what it
  // showed; a new caller in any package breaks it. 0.1 s.
  "tests/e2e/trust-accept-digest-policy.test.js",
];

/**
 * The root tests whose failure a package-source change can cause on its own,
 * because they assert that two definitions agree rather than that code behaves.
 * Two shapes, both drift:
 *
 * - a checked-in artifact generated from a source (the prompt census registry,
 *   the bundled iso-map skill, the generated CLAUDE.md/AGENTS.md pair, the
 *   committed `.rex/prd_tree` against rex's slug rule);
 * - a definition deliberately duplicated across a tier boundary, where neither
 *   side may import the other (core's layout resolver and llm-client's, web's
 *   run-option table and hench's, core's task-class list and llm-client's
 *   registry, a gateway's re-export surface and its upstream public API).
 *
 * They are a separate label from {@link ROOT_POLICY_TEST_FILES} rather than
 * more entries in it because they cost about 14 s against that set's 2 s, and
 * the cheap gate is worth being able to run on its own. The fifteen entries
 * added after the first four cost about 2 s of that: `prompt-census` dominates
 * the label and the rest fill the other workers beside it. Both labels are
 * selected by the same condition (a change under `packages/<dir>/src/`), so a
 * source change runs both; `root` supersedes both.
 *
 * Without them a change to a package source outside `src/cli/` never ran a
 * drift test at the gate: the gate went green, hench committed, and CI went red
 * after the run (#546 review finding F1, and its recurrence in the review of
 * the task that closed F1 for only the four files it named).
 *
 * Membership rule, applied in the audit recorded in TESTING.md: a root test
 * belongs here when it reads a package source — or two packages' definitions of
 * one thing — and fails on a mismatch. A root test that drives a package
 * through its public API and asserts behaviour does not: its regressions are
 * the package suite's job, and running them all here would be running `root`.
 */
export const ROOT_DRIFT_TEST_FILES = [
  "tests/e2e/open-source-scope.test.js",
  // A checked-in artifact generated from a package source.
  "tests/e2e/prompt-census.test.js",
  "tests/e2e/iso-skill-drift.test.js",
  "tests/e2e/hench-config-gate-contract.test.js",
  "tests/e2e/instruction-alignment.test.js",
  "tests/e2e/prd-slug-conformance.test.js",
  "tests/e2e/assistant-parity-smoke.test.js",
  "tests/e2e/skill-commit-isolation.test.js",
  // One definition, duplicated across a tier boundary.
  "tests/e2e/run-options-contract.test.js",
  "tests/e2e/catalog-runtime-contract.test.js",
  "tests/e2e/run-liveness-parity.test.js",
  "tests/e2e/validation-slot-parity.test.js",
  "tests/unit/app-contract-parity.test.js",
  "tests/unit/app-state-fits-pages.test.js",
  "tests/unit/desktop-needs-parity.test.js",
  "tests/integration/layout-resolver-contract.test.js",
  "tests/integration/task-class-sync.test.js",
  "tests/integration/task-class-registry.test.js",
  "tests/integration/primer-fingerprint-contract.test.js",
  "tests/integration/effective-agent-config-contract.test.js",
  "tests/integration/prd-delta-cli-agreement.test.js",
  "tests/integration/command-effects-manifest-contract.test.js",
  "tests/integration/analyze-help-parity.test.js",
  // A gateway's re-export surface against the upstream public API.
  "tests/integration/cross-package-contracts.test.js",
  "tests/integration/web-server-viewer-boundary.test.js",
];

/**
 * The root tests that read a documentation page and fail when it is stale or
 * incomplete: every command documented in the README and the guide, every guide
 * page linking the skills reference, every command a user doc names existing,
 * the generated section of the CLI/UI gap page, the CLI error codes the smoke
 * parity contract documents. A docs-only change selects this label and nothing
 * else, so it stays cheap; {@link VALIDATED_DOC_PAGES} says which pages select
 * it. A unit test fails if a listed file is missing, and another fails when a
 * root test reads a docs page that no group maps to a subset running it.
 */
export const ROOT_DOCS_TEST_FILES = [
  "tests/unit/hench-mcp-contract.test.js",
  "tests/e2e/command-docs-parity.test.js",
  "tests/e2e/docs-skill-refs.test.js",
  "tests/e2e/docs-command-refs.test.js",
  "tests/e2e/cli-ui-gap-drift.test.js",
  "tests/unit/cli-smoke-parity.test.js",
  "tests/e2e/docs-skill-table-drift.test.js",
];

/**
 * Label of the extensions e2e suite: the fixture extension driven through the
 * real CLI and a real hub. Also a subset of `root`.
 */
export const ROOT_EXTENSIONS_LABEL = "root-extensions";

/**
 * The root test that proves the extensions contract across process
 * boundaries (TESTING.md, "Required Tests"). It must run on every change to
 * dispatch, discovery or the hub proxy. Dispatch and discovery live in core,
 * whose every change selects `root`; the hub's side lives in web, whose source
 * changes otherwise select only web and the policy and drift subsets, so
 * {@link EXTENSION_HUB_FILES} select this label.
 */
export const ROOT_EXTENSIONS_TEST_FILES = ["tests/e2e/extension-fixture.test.js"];

/**
 * The web hub sources that serve extensions: the `/x/<name>/` proxy, the
 * sidecar lifecycle and the extension API. A unit test fails if one is missing.
 */
export const EXTENSION_HUB_FILES = [
  "packages/web/src/hub/proxy.ts",
  "packages/web/src/hub/sidecars.ts",
  "packages/web/src/hub/extensions.ts",
];

/**
 * Every label that runs a subset of `root`'s files, mapped to those files, in
 * run order. `root` supersedes all of them, and `all` / `packages` leave them
 * out. A unit test fails if a listed file is missing or appears twice.
 */
export const ROOT_SUBSET_TEST_FILES = {
  [ROOT_POLICY_LABEL]: ROOT_POLICY_TEST_FILES,
  [ROOT_DRIFT_LABEL]: ROOT_DRIFT_TEST_FILES,
  [ROOT_DOCS_LABEL]: ROOT_DOCS_TEST_FILES,
  [ROOT_EXTENSIONS_LABEL]: ROOT_EXTENSIONS_TEST_FILES,
};

/** The root-subset labels, in run order. */
export const ROOT_SUBSET_LABELS = Object.keys(ROOT_SUBSET_TEST_FILES);

/**
 * Labels that each run one vitest `--shard` of `root`, mapped to the shard.
 * Vitest sorts the files by a hash of each path and cuts the list into equal
 * parts, so there is no file list to keep, though leaving a file out moves the
 * cut. tests/e2e/root-shards.test.js lists the halves with the runner's evals
 * exclusion (scripts/lib/evals-exclude.mjs) and checks them against vitest's
 * own listing. CI runs one half per job so no job
 * carries the whole root suite. `root` supersedes them, and `all`, `packages`
 * and `affected` never select them.
 */
export const ROOT_SHARDS = { "root-shard-1": "1/2", "root-shard-2": "2/2" };

/** The root-shard labels, in run order. */
export const ROOT_SHARD_LABELS = Object.keys(ROOT_SHARDS);

/** Every label that runs part of `root`: the shards and the subsets. */
export const ROOT_PART_LABELS = [...ROOT_SHARD_LABELS, ...ROOT_SUBSET_LABELS];

/**
 * Checked-in artifacts that a root test parses and validates, each mapped to
 * the root subset that runs that test and to the test itself.
 *
 * `selectAffected` short-circuits Markdown and `docs/` before the
 * `ROOT_PREFIXES` check, because a prose edit should run nothing. But a few
 * files under `tests/` and `docs/` are not prose: a root test reads them and
 * fails when they disagree with the code. Changed on their own — the only case
 * where this bites, since any code in the same change selects the suite anyway —
 * they selected no suite at all, so the gate went green on a change CI fails
 * (#546 review finding F2).
 *
 * This is an explicit list rather than a `tests/*-inventory.md` glob so it can
 * be *checked* rather than assumed: a unit test requires each `test` to exist,
 * to mention the artifact's path, and to be a file the mapped subset runs.
 * `tests/unit-test-constant-inventory.md` is absent deliberately — no test reads
 * it, so editing it alone still selects nothing.
 *
 * The map is an exception to the short-circuit, not an override of the rules
 * above it: entries select one subset, never full `root`, so a prose edit to an
 * inventory does not cost the whole root suite.
 */
export const VALIDATED_ARTIFACTS = {
  "OPEN_SOURCE_SCOPE.md": {
    label: ROOT_DRIFT_LABEL,
    test: "tests/e2e/open-source-scope.test.js",
  },
  "tests/shell-spawn-inventory.md": {
    label: ROOT_POLICY_LABEL,
    test: "tests/e2e/shell-spawn-inventory-policy.test.js",
  },
  "tests/wall-clock-assertion-inventory.md": {
    label: ROOT_POLICY_LABEL,
    test: "tests/e2e/wall-clock-inventory-policy.test.js",
  },
  // Also read at run time by the guard in every unit tier; a row removed
  // without fixing its file fails there, which the file's own package catches
  // when the fix lands in the same change.
  "tests/unit-tier-register.md": {
    label: ROOT_POLICY_LABEL,
    test: "tests/e2e/unit-tier-register-policy.test.js",
  },
  // `tests/layout-literal-inventory.md` was here while the `.n-dx*` half was a
  // ratchet and the policy test parsed its rows for ceilings. That sweep
  // landed, the rule became a wall, and the file is now prose beside the test
  // rather than an input to it — so an edit to it selects nothing, like
  // `tests/unit-test-constant-inventory.md`.
  "docs/analysis/prompt-token-baseline.md": {
    label: ROOT_DRIFT_LABEL,
    test: "tests/e2e/prompt-census.test.js",
  },
  "docs/analysis/prompt-token-baseline.json": {
    label: ROOT_DRIFT_LABEL,
    test: "tests/e2e/prompt-census.test.js",
  },
};

/**
 * Documentation pages a root test reads, as groups: `match` says which paths
 * belong and `tests` names the tests that read them (all in `label`'s subset).
 * The exact-path map above cannot express "every page in docs/guide/", and
 * listing them would go stale the day a page is added. Same rule as there:
 * selects one subset, never full `root`.
 *
 * - `command-docs-parity` reads the README, `packages/core/README.md` and
 *   `docs/guide/commands.md`.
 * - `docs-skill-refs` reads every `docs/guide/*.md` except `skills.md`, which it
 *   exempts.
 * - `docs-command-refs` reads `docs/index.md` and every page under
 *   `docs/guide/` and `docs/packages/`, nested ones and `skills.md` included.
 * - `cli-ui-gap-drift` reads `docs/cli-ui-gap.md`.
 * - `docs-skill-table-drift` reads the skill table in `docs/guide/skills.md`.
 * - `cli-smoke-parity` reads the error-code table in
 *   `docs/contributing/cli-smoke-parity.md`.
 * - `assistant-parity-smoke` is a root-drift file that also reads two pages.
 *
 * Hand-written, but checked: tests/unit/select-suites.test.js scans every root
 * test for the docs pages and directories it reads from the repository root
 * and fails on one no group maps to a subset running that test, and fails a
 * group whose tests never mention a path it matches.
 */
export const VALIDATED_DOC_PAGES = [
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/unit/hench-mcp-contract.test.js"],
    match: (file) => file === "docs/architecture/hench-mcp-access.md",
  },
  {
    label: ROOT_DRIFT_LABEL,
    tests: ["tests/e2e/instruction-alignment.test.js"],
    match: (file) => file === "docs/architecture/public-surface.md",
  },
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/e2e/command-docs-parity.test.js"],
    match: (file) => file === "README.md" || file === "packages/core/README.md" || file === "docs/guide/commands.md",
  },
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/e2e/docs-skill-refs.test.js"],
    match: (file) => /^docs\/guide\/[^/]+\.md$/.test(file) && file !== "docs/guide/skills.md",
  },
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/e2e/docs-command-refs.test.js"],
    match: (file) => file === "docs/index.md" || /^docs\/(guide|packages)\/.+\.md$/.test(file),
  },
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/e2e/cli-ui-gap-drift.test.js"],
    match: (file) => file === "docs/cli-ui-gap.md",
  },
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/e2e/docs-skill-table-drift.test.js"],
    match: (file) => file === "docs/guide/skills.md",
  },
  {
    label: ROOT_DOCS_LABEL,
    tests: ["tests/unit/cli-smoke-parity.test.js"],
    match: (file) => file === "docs/contributing/cli-smoke-parity.md",
  },
  {
    label: ROOT_DRIFT_LABEL,
    tests: ["tests/e2e/assistant-parity-smoke.test.js"],
    match: (file) => file === "docs/guide/troubleshooting.md" || file === "packages/web/README.md",
  },
];

/** A change to any of these can alter every suite, so every suite runs. */
export const RUN_EVERYTHING_FILES = [
  "pnpm-lock.yaml",
  "package.json",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "vitest.config.js",
  "scripts/run-all-tests.mjs",
  "scripts/run-vitest-bind-aware.mjs",
];

/**
 * Directories whose every file can alter every suite. The fetch recorder in
 * tests/fixtures/no-network/ is preloaded into every harness-built CLI and its
 * loopback rule is the unit-tier guard's, in every suite; the harness names it
 * with join(), which the tooling scan (scripts/lib/workspace-manifests.mjs)
 * cannot read.
 */
export const RUN_EVERYTHING_PREFIXES = ["tests/fixtures/no-network/"];

/** Instruction surfaces the root e2e tests assert on (drift, parity). */
const INSTRUCTION_EXACT = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  ".mcp.json",
  ".rex/workflow.md",
  ".rex/n-dx_workflow.md",
]);
const INSTRUCTION_PREFIXES = [".claude/", ".agents/", ".codex/", "packages/core/assistant-assets/"];

/** Machine-written state: never selects anything. */
const STATE_PREFIXES = [".rex/prd_tree/", ".hench/", ".sourcevision/"];

/** Directories whose changes always run the root suite. */
const ROOT_PREFIXES = ["scripts/", "tests/", ".github/"];

const isMarkdown = (file) => file.endsWith(".md");

function isInstructionSurface(file) {
  return INSTRUCTION_EXACT.has(file) || INSTRUCTION_PREFIXES.some((p) => file.startsWith(p));
}

/**
 * The root `tests/` modules a package's vitest config loads — its
 * `../../tests/…` imports and setupFiles entries — read from the config's text,
 * so the list cannot go stale. Root-relative, deduplicated.
 *
 * @param {string} configText a `packages/<dir>/vitest.config.*` file's contents
 * @returns {string[]}
 */
export function vitestConfigTooling(configText) {
  return [...new Set([...configText.matchAll(/["'`]\.\.\/\.\.\/(tests\/[^"'`]+)["'`]/g)].map((m) => m[1]))];
}

/**
 * @typedef {object} Manifest
 * @property {string} dir  directory name under packages/
 * @property {string} name package name (`@n-dx/rex`)
 * @property {boolean} hasTest whether it defines a `test` script
 * @property {boolean} [hasTestCoverage] whether it defines a `test:coverage` script
 * @property {Record<string, string>} [dependencies]
 * @property {Record<string, string>} [devDependencies]
 * @property {string[]} [testTooling] root `tests/` modules its vitest config
 *   loads, directly (see vitestConfigTooling) or through one of them
 */

/**
 * Canonical labels, in run order: root, the root shards and subsets, then
 * packages in manifest order. `all` and run-everything selections leave out
 * the shards and subsets, which root already covers.
 */
export function validLabels(manifests) {
  return [ROOT_LABEL, ...ROOT_PART_LABELS, ...manifests.filter((m) => m.hasTest).map((m) => m.dir)];
}

/**
 * Resolve CLI tokens (`rex,web`, `@n-dx/rex`, `packages`, …) to canonical labels.
 * @param {string[]} tokens
 * @param {Manifest[]} manifests
 * @returns {{ labels: string[] } | { unknown: string[], valid: string[] }}
 */
export function resolveLabels(tokens, manifests) {
  const valid = validLabels(manifests);
  const packageLabels = valid.filter((l) => l !== ROOT_LABEL && !ROOT_PART_LABELS.includes(l));
  const byName = new Map(manifests.filter((m) => m.hasTest).map((m) => [m.name, m.dir]));
  const wanted = new Set();
  const unknown = [];

  for (const raw of tokens.flatMap((t) => t.split(","))) {
    const token = raw.trim();
    if (!token) continue;
    if (token === "all") valid.forEach((l) => wanted.add(l));
    else if (token === "packages") packageLabels.forEach((l) => wanted.add(l));
    else if (valid.includes(token)) wanted.add(token);
    else if (byName.has(token)) wanted.add(byName.get(token));
    else unknown.push(token);
  }
  if (unknown.length > 0) return { unknown, valid };
  // root runs every shard's and subset's files already; never run them twice.
  if (wanted.has(ROOT_LABEL)) ROOT_PART_LABELS.forEach((l) => wanted.delete(l));
  return { labels: valid.filter((l) => wanted.has(l)) };
}

/**
 * The package suites among `labels` that `--coverage` cannot run: it runs a
 * package as its `test:coverage` script, so a package without one would fail
 * with ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT. Root labels run through the root
 * vitest config and never need the script.
 * @param {string[]} labels canonical labels, as resolveLabels or selectAffected return them
 * @param {Manifest[]} manifests
 * @returns {string[]}
 */
export function suitesWithoutCoverageScript(labels, manifests) {
  const byDir = new Map(manifests.map((m) => [m.dir, m]));
  return labels.filter((label) => byDir.has(label) && !byDir.get(label).hasTestCoverage);
}

/** Package dirs that depend on `dir`, transitively, via manifest dependencies. */
function dependentsOf(dir, manifests) {
  const nameOf = new Map(manifests.map((m) => [m.dir, m.name]));
  const found = [];
  const queue = [dir];
  const seen = new Set([dir]);
  while (queue.length > 0) {
    const targetName = nameOf.get(queue.shift());
    for (const m of manifests) {
      if (seen.has(m.dir)) continue;
      if (m.dependencies?.[targetName] !== undefined || m.devDependencies?.[targetName] !== undefined) {
        seen.add(m.dir);
        found.push(m.dir);
        queue.push(m.dir);
      }
    }
  }
  return found;
}

/**
 * @param {string[]} changedFiles repo-relative, forward slashes
 * @param {Manifest[]} manifests every workspace package, including those with no
 *   test script (core)
 * @returns {{ suites: string[], reasons: Record<string, string> }} suites in run order
 */
export function selectAffected(changedFiles, manifests) {
  const reasons = new Map();
  const mark = (label, why) => {
    if (!reasons.has(label)) reasons.set(label, why);
  };
  const dirs = new Set(manifests.map((m) => m.dir));
  const testable = validLabels(manifests);
  const finish = () => {
    if (reasons.has(ROOT_LABEL)) ROOT_PART_LABELS.forEach((l) => reasons.delete(l));
    const suites = testable.filter((l) => reasons.has(l));
    return { suites, reasons: Object.fromEntries(suites.map((l) => [l, reasons.get(l)])) };
  };

  const everything = changedFiles.find(
    (f) => RUN_EVERYTHING_FILES.includes(f) || RUN_EVERYTHING_PREFIXES.some((p) => f.startsWith(p)),
  );
  if (everything) {
    testable.forEach((l) => mark(l, `${everything} changed (runs every suite)`));
    return finish();
  }

  /** A change to a package's own sources: its suite and every dependent's. */
  const markPackage = (dir, file) => {
    mark(dir, file);
    for (const dependent of dependentsOf(dir, manifests)) mark(dependent, `dependent of ${dir}`);
  };

  for (const file of changedFiles) {
    if (isInstructionSurface(file)) {
      mark(ROOT_LABEL, file);
      continue;
    }
    // An exact path a root test validates. Checked here, with the other exact
    // paths, so the Markdown/docs short-circuit below cannot swallow it.
    const validated = VALIDATED_ARTIFACTS[file];
    if (validated) {
      mark(validated.label, file);
      continue;
    }
    const pages = VALIDATED_DOC_PAGES.filter((g) => g.match(file));
    if (pages.length > 0) {
      for (const g of pages) mark(g.label, file);
      continue;
    }
    if (STATE_PREFIXES.some((p) => file.startsWith(p))) continue;

    const match = /^packages\/([^/]+)\/(.*)$/.exec(file);
    if (match && dirs.has(match[1])) {
      const [, dir, rest] = match;
      if (dir === "core") {
        // core has no suite of its own; its tests are the root suite.
        if (!isMarkdown(file)) mark(ROOT_LABEL, file);
        if (file === "packages/core/cli.js" || /^packages\/core\/extensions?[^/]*\.js$/.test(file)) mark("graview", file);
      } else if (rest === "package.json") {
        markPackage(dir, file);
        mark(ROOT_LABEL, file);
        if (dir === "graview-face") mark("graview", file);
      } else if (rest.startsWith("tests/")) {
        mark(dir, file);
        // Policy only: a test file is policed (shell/wall-clock inventories),
        // but no checked-in artifact is generated from one, so not root-drift.
        mark(ROOT_POLICY_LABEL, file);
      } else if (rest.startsWith("docs/") || isMarkdown(rest)) {
        // docs only: nothing to test
      } else {
        markPackage(dir, file);
        if (rest.startsWith("src/")) {
          // A source change can violate a static policy and can leave a
          // generated artifact stale, so both root subsets run.
          mark(ROOT_POLICY_LABEL, file);
          mark(ROOT_DRIFT_LABEL, file);
        }
        if (rest.startsWith("src/cli/")) mark(ROOT_LABEL, file);
        if (file.startsWith("packages/web/src/hub/")) mark(ROOT_EXTENSIONS_LABEL, file);
      }
      continue;
    }

    // Shared vitest tooling (tests/test-max-workers.mjs, the setup files…):
    // every package whose config loads it, as well as root below.
    for (const m of manifests) {
      if (m.testTooling?.includes(file)) mark(m.dir, `${file} (loaded by its vitest config)`);
    }

    if (isMarkdown(file) || file.startsWith("docs/")) continue;
    if (ROOT_PREFIXES.some((p) => file.startsWith(p)) || !file.includes("/")) mark(ROOT_LABEL, file);
  }
  return finish();
}

/**
 * Paths from `git status --porcelain -z --untracked-files=all`. A rename or copy
 * entry is followed by its source path as a separate NUL field; both count.
 */
export function parsePorcelainZ(output) {
  const fields = output.split("\0");
  const files = [];
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i];
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) {
      const source = fields[++i];
      if (source) files.push(source);
    }
  }
  return files;
}
