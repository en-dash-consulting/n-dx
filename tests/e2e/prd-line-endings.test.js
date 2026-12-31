/**
 * Regression: rex serializes PRD files with LF; on a Windows CRLF checkout,
 * a `.gitattributes` rule must pin those files to LF so rex writes and git
 * agree and no spurious line-ending churn appears in `git status`.
 *
 * See GitHub #283 (under #92). Fix: `.gitattributes` with `eol=lf` for the
 * serialized `.rex/` outputs. This test is platform-independent — it asserts
 * git's resolved `eol` attribute and that on-disk PRD markdown is LF-only.
 */
import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { eolPatternsFor, gitattributesMergeRules } from "../../packages/core/gitattributes-pins.js";
import { resolveLayout } from "../../packages/core/layout.js";
import { removeTempDirSync } from "../temp-dir.mjs";

const REPO_ROOT = process.cwd();
// The repository's PRD in whichever layout it is in: v1 is one prd_tree/, v2
// (after `ndx migrate --apply`) is product/ and changes/.
const PRD_DIRS = ["prd_tree", "product", "changes"]
  .map((name) => join(".rex", name))
  .filter((rel) => existsSync(join(REPO_ROOT, rel)));
const PRD_PATHSPECS = PRD_DIRS.map((rel) => `${rel.split("\\").join("/")}/`);

/** Collect up to `limit` serialized markdown files under the PRD tree. */
function collectPrdMarkdown(dir, acc = [], limit = 20) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (acc.length >= limit) break;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) collectPrdMarkdown(p, acc, limit);
    else if (entry.name.endsWith(".md")) acc.push(p);
  }
  return acc;
}

/** git wants forward-slash, repo-relative paths. */
function gitPath(absPath) {
  return relative(REPO_ROOT, absPath).split("\\").join("/");
}

describe("PRD serialized files are pinned to LF (issue #283)", () => {
  const samples = PRD_DIRS.flatMap((rel) => collectPrdMarkdown(join(REPO_ROOT, rel)));

  it("finds PRD markdown to validate", () => {
    expect(samples.length).toBeGreaterThan(0);
  });

  it("git resolves eol=lf for PRD markdown (requires .gitattributes rule)", () => {
    const out = execFileSync(
      "git",
      ["check-attr", "eol", "--", gitPath(samples[0])],
      { encoding: "utf8", cwd: REPO_ROOT },
    );
    // e.g. ".rex/prd_tree/foo/index.md: eol: lf"
    expect(out.trim()).toMatch(/: lf$/);
  });

  it("an LF write to a tracked PRD file produces no git churn", () => {
    // rex always serializes with LF. Without the .gitattributes rule and with
    // core.autocrlf=true, git flags every such write as modified. With the
    // rule, LF is the pinned form, so an LF write is a no-op to git.
    // lfWriteChurn decides that without writing the file: the bytes on disk
    // must already be LF and the LF content must hash to the index blob.
    //
    // The probe file must be one git currently reports as clean. Picking the
    // first tracked file unconditionally made this test fail whenever that
    // particular file happened to have uncommitted edits — which is routine,
    // since working on a PRD task rewrites its own item file to mark it
    // in_progress. The assertion below cannot tell content churn from
    // line-ending churn, so it is only meaningful on an already-clean file.
    const dirty = new Set(
      execFileSync("git", ["status", "--porcelain", "--", ...PRD_PATHSPECS], {
        encoding: "utf8",
        cwd: REPO_ROOT,
      })
        .split("\n")
        .filter(Boolean)
        // Porcelain v1 is `XY <path>`; paths here never contain spaces or
        // rename arrows, so the first space-run split is enough.
        .map((line) => line.slice(3).trim()),
    );

    // It must also still be present on disk, not merely tracked and clean: a
    // PRD restructure (rex reslugs whole directories) leaves the old paths
    // tracked-but-deleted in the working tree until the change is committed,
    // and such a path used to blow this test up with ENOENT rather than
    // testing anything. The dirty set catches most of those, but the guard is
    // cheap and does not depend on parsing porcelain output correctly.
    const tracked = execFileSync("git", ["ls-files", "--", ...PRD_PATHSPECS], {
      encoding: "utf8",
      cwd: REPO_ROOT,
    })
      .split("\n")
      .filter((p) => p.endsWith(".md"))
      .find((p) => !dirty.has(p) && existsSync(join(REPO_ROOT, p)));
    expect(
      tracked,
      "expected a clean tracked PRD markdown file present on disk",
    ).toBeTruthy();

    expect(lfWriteChurn(REPO_ROOT, tracked)).toEqual({ bytesDiffer: false, blobDiffers: false });
  });
});

/**
 * Whether rewriting the clean tracked file `path` with its LF form would make
 * `git status` report it modified, decided without writing anything: the PRD
 * is read-only inside hench's tool sandbox, and a write would race a
 * concurrent PRD writer.
 *
 * Two halves, both needed for a clean status after the write:
 * - `bytesDiffer`: the bytes on disk differ from their LF form. git sees the
 *   size change and reports the file modified without rehashing it. This is
 *   the #283 case — no eol pin, core.autocrlf=true, LF in the index, CRLF on
 *   disk — where the blob below still matches.
 * - `blobDiffers`: the LF content, run through the path's clean conversion
 *   (eol, autocrlf), hashes to a blob other than the index's.
 */
function lfWriteChurn(root, path) {
  const onDisk = readFileSync(join(root, path));
  const lf = onDisk.toString("utf8").replace(/\r\n/g, "\n");
  const written = execFileSync("git", ["hash-object", "--stdin", `--path=${path}`], {
    input: lf,
    encoding: "utf8",
    cwd: root,
  }).trim();
  const indexed = execFileSync("git", ["rev-parse", `:${path}`], { encoding: "utf8", cwd: root }).trim();
  return { bytesDiffer: !onDisk.equals(Buffer.from(lf, "utf8")), blobDiffers: written !== indexed };
}

describe("lfWriteChurn agrees with git status after an LF write", () => {
  // A throwaway repository in the #283 setup: core.autocrlf=true and an LF blob
  // checked out as CRLF. Only this repository is written; the PRD never is.
  let dir;
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const LF = "a\nb\n";

  /** Re-check out f.md so its on-disk form comes from the current attributes. */
  function checkoutFresh() {
    rmSync(join(dir, "f.md"));
    git("checkout", "--", "f.md");
  }

  /** The ground truth the check stands in for: write LF, ask git status. */
  function statusAfterLfWrite() {
    writeFileSync(join(dir, "f.md"), LF);
    return git("status", "--porcelain", "--", "f.md").trim();
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ndx-prd-eol-"));
    git("init", "-q");
    git("config", "core.autocrlf", "true");
    git("config", "user.name", "test");
    git("config", "user.email", "test@example.invalid");
    git("config", "commit.gpgsign", "false");
    writeFileSync(join(dir, "f.md"), LF);
    git("add", "f.md");
    git("commit", "-qm", "lf blob");
  });

  afterEach(() => {
    removeTempDirSync(dir);
  });

  it("reports churn with no eol pin, autocrlf=true, LF in the index and CRLF on disk", () => {
    checkoutFresh();
    expect(readFileSync(join(dir, "f.md"), "utf8")).toBe("a\r\nb\r\n");
    expect(git("status", "--porcelain").trim()).toBe("");

    // The blob comparison alone passes here; the byte check catches it.
    expect(lfWriteChurn(dir, "f.md")).toEqual({ bytesDiffer: true, blobDiffers: false });
    expect(statusAfterLfWrite()).toBe("M f.md");
  });

  it("reports no churn with an eol=lf pin", () => {
    writeFileSync(join(dir, ".gitattributes"), "*.md text eol=lf\n");
    git("add", ".gitattributes");
    git("commit", "-qm", "pin");
    checkoutFresh();
    expect(git("status", "--porcelain").trim()).toBe("");

    expect(lfWriteChurn(dir, "f.md")).toEqual({ bytesDiffer: false, blobDiffers: false });
    expect(statusAfterLfWrite()).toBe("");
  });
});

describe("other n-dx-serialized tracked files are pinned to LF", () => {
  // Representative file per tool-written surface. Every one of these is
  // rewritten by an n-dx command (hench run, sourcevision analyze, ndx
  // config, ndx init) with LF, so each needs the same eol=lf pin as .rex/.
  const surfaces = [
    ".hench/config.json",
    ".sourcevision/hints.md",
    ".sourcevision/llms.txt",
    ".n-dx.json",
    "AGENTS.md",
    "CLAUDE.md",
    ".agents/skills/ndx-work/SKILL.md",
    ".claude/skills/ndx-work/SKILL.md",
    ".codex/config.toml",
    // v2 PRD trees: Markdown and state.yaml in both roots, on either layout,
    // and the fixture the v2 writer tests compare byte-for-byte.
    ".rex/product/checkout/state.yaml",
    ".ndx/rex/product/index.md",
    ".ndx/rex/product/checkout/state.yaml",
    ".ndx/rex/changes/add-apple-pay/index.md",
    ".ndx/rex/changes/add-apple-pay/state.yaml",
    "packages/rex/tests/fixtures/v2-tree/product/index.md",
    "packages/rex/tests/fixtures/v2-tree/changes/add-apple-pay/state.yaml",
    // language-pack fixtures: sources and goldens are compared byte-for-byte.
    "packages/lang-java/tests/fixtures/language-packs/java/golden.json",
    "packages/lang-java/tests/fixtures/language-packs/java/src/Example.java",
    "packages/lang-go/tests/fixtures/language-packs/go/golden.json",
  ];

  it.each(surfaces)("git resolves eol=lf for %s", (path) => {
    const out = execFileSync("git", ["check-attr", "eol", "--", path], {
      encoding: "utf8",
      cwd: REPO_ROOT,
    });
    expect(out.trim()).toMatch(/: lf$/);
  });
});

// ── Sync guard: the injector list and the repo's own .gitattributes must not
// drift apart. The pins originally shipped incomplete precisely because these
// two sources diverged (one was updated, the other wasn't), so a per-pattern
// check isn't enough — assert the FULL pattern sets are equal.
describe("the injected eol=lf pins stay in sync with n-dx's own .gitattributes", () => {
  /**
   * The patterns `ndx init` would write into *this* repo. Resolved against the
   * repo root rather than taken from a constant: the pins name the directories
   * the layout puts the state in, and n-dx's own checkout is on the legacy
   * layout, so this is the set its `.gitattributes` must match.
   */
  const injectedPatterns = () => eolPatternsFor(REPO_ROOT);

  /**
   * Marker that ends the injector-managed region of .gitattributes. Pins below
   * it are specific to this repo's layout (shebang scripts, bin entries) and are
   * deliberately absent from GITATTRIBUTES_EOL_RULES, which `ndx init` writes
   * into consumer projects that have no such files.
   */
  const REPO_ONLY_MARKER = "# repo-only eol pins (not injected by ndx init)";

  /**
   * First-token glob pattern of each `eol=lf` line in a .gitattributes body,
   * limited to the injector-managed region above {@link REPO_ONLY_MARKER}.
   */
  function eolPatternsFromGitattributes(body) {
    const injectorRegion = body.split(REPO_ONLY_MARKER)[0];
    return injectorRegion
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("eol=lf"))
      .map((line) => line.split(/\s+/)[0]);
  }

  it("the repo-only marker is present so the guard scopes the right region", () => {
    const repoBody = readFileSync(join(REPO_ROOT, ".gitattributes"), "utf-8");
    // If the marker is renamed or dropped, eolPatternsFromGitattributes silently
    // widens to the whole file and this suite starts failing for the wrong
    // reason. Assert it explicitly so the cause is obvious.
    expect(repoBody).toContain(REPO_ONLY_MARKER);
  });

  it("the injected rule set equals the repo .gitattributes eol=lf pattern set", () => {
    const injectorPatterns = injectedPatterns();
    const repoBody = readFileSync(join(REPO_ROOT, ".gitattributes"), "utf-8");
    const repoPatterns = eolPatternsFromGitattributes(repoBody);

    // Equality of sets — any pattern present in one source but not the other is
    // the drift this guard exists to catch. Sorted arrays give a readable diff.
    expect([...new Set(injectorPatterns)].sort()).toEqual(
      [...new Set(repoPatterns)].sort(),
    );
  });

  it("neither source has duplicate eol=lf patterns", () => {
    const injectorPatterns = injectedPatterns();
    expect(injectorPatterns.length).toBe(new Set(injectorPatterns).size);

    const repoPatterns = eolPatternsFromGitattributes(
      readFileSync(join(REPO_ROOT, ".gitattributes"), "utf-8"),
    );
    expect(repoPatterns.length).toBe(new Set(repoPatterns).size);
  });
});

// ── Merge-driver pins: the injected merge rules must also route n-dx's own
// tree. Without its pin a v2 state.yaml falls back to git's text merge, which
// conflicts on adjacent rows (concurrent child adds in one folder).
describe("the injected merge-driver pins are in n-dx's own .gitattributes", () => {
  it.each(gitattributesMergeRules(resolveLayout(REPO_ROOT)))("%s", (rule) => {
    const lines = readFileSync(join(REPO_ROOT, ".gitattributes"), "utf-8")
      .split("\n")
      .map((line) => line.trim().split(/\s+/).join(" "));
    expect(lines).toContain(rule);
  });

  it.each([
    [".rex/prd_tree/some-epic/index.md", "rex-prd"],
    [".rex/product/state.yaml", "rex-state"],
    [".rex/product/checkout/state.yaml", "rex-state"],
    [".rex/changes/add-apple-pay/state.yaml", "rex-state"],
  ])("git resolves the merge driver for %s", (path, driver) => {
    const out = execFileSync("git", ["check-attr", "merge", "--", path], { encoding: "utf8", cwd: REPO_ROOT });
    expect(out.trim()).toBe(`${path}: merge: ${driver}`);
  });
});

// ── Shebang files must be LF ────────────────────────────────────────────────
// A `#!...\r\n` shebang is broken two ways: Unix refuses to execute the file
// ("bad interpreter: /usr/bin/env node^M"), and vitest's module transform emits
// unparseable code for it, so any test importing such a script dies at
// collection with a locationless `SyntaxError: Invalid or unexpected token`.
// Linux CI never sees this — the index is LF — so only Windows checkouts
// (core.autocrlf=true) hit it. These assertions are platform-independent: they
// read git's resolved attribute, not the working-tree bytes.
describe("hashbang-bearing tracked files are pinned to LF", () => {
  /** Tracked files whose first two bytes are `#!`. */
  function trackedShebangFiles() {
    const tracked = execFileSync("git", ["ls-files"], {
      encoding: "utf8",
      cwd: REPO_ROOT,
      maxBuffer: 32 * 1024 * 1024,
    })
      .split("\n")
      .filter(Boolean);

    return tracked.filter((rel) => {
      try {
        // Read the first two bytes only — cheaper than loading every file, and
        // avoids one git process per file (which is too slow for a test).
        const fd = openSync(join(REPO_ROOT, rel), "r");
        try {
          const buf = Buffer.alloc(2);
          readSync(fd, buf, 0, 2, 0);
          return buf[0] === 0x23 && buf[1] === 0x21; // "#!"
        } finally {
          closeSync(fd);
        }
      } catch {
        return false; // unreadable or deleted in the working tree
      }
    });
  }

  const shebangFiles = trackedShebangFiles();

  it("finds hashbang files to validate", () => {
    expect(shebangFiles.length).toBeGreaterThan(0);
  });

  it("git resolves eol=lf for every hashbang file", () => {
    // One batched check-attr call: `--stdin` reads the whole path list at once.
    const out = execFileSync("git", ["check-attr", "eol", "--stdin"], {
      encoding: "utf8",
      cwd: REPO_ROOT,
      input: shebangFiles.join("\n"),
      maxBuffer: 32 * 1024 * 1024,
    });

    const unpinned = out
      .split("\n")
      .filter((line) => line.trim() && !line.endsWith(": lf"))
      .map((line) => line.split(":")[0]);

    expect(
      unpinned,
      "add an eol=lf pin in .gitattributes for these shebang files — a CRLF " +
        "shebang breaks Unix execution and vitest's transform",
    ).toEqual([]);
  });
});
