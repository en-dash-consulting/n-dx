import { execFileSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import type { ItemLevel, ItemStatus, PRDItem } from "../../../../src/schema/v1.js";
import { classifyV1Tree } from "../../../../src/migrations/v1-to-v2/migration-plan.js";
import { draftCapabilitySpecs } from "../../../../src/migrations/v1-to-v2/capability-spec.js";
import { readCapabilityCodeFiles, readCodeEvidence, readCommitCodeFiles } from "../../../../src/migrations/v1-to-v2/code-files.js";
import { removeTempDir } from "../../../../../../tests/temp-dir.mjs";

let seq = 0;
function item(level: ItemLevel, title: string, children: PRDItem[] = [], status: ItemStatus = "completed", extra: Partial<PRDItem> = {}): PRDItem {
  seq += 1;
  return { id: `${level}-${seq}`, level, title, status, children, ...extra };
}

const TEST_FILES = [
  "packages/rex/tests/unit/core/next-task.test.ts",
  "packages/web/tests/unit/live-tab.test.ts",
];

/** Two capabilities: one the analysis knows about, one it does not. */
function tree(): PRDItem[] {
  return [
    item("epic", "Rex", [
      item("feature", "Task selection", [], "completed", {
        description: "Picks the next actionable task by priority and dependencies.",
        acceptanceCriteria: ["Selection honours blockedBy", "The next task is chosen by priority"],
      }),
      item("feature", "Billing portal", [], "completed", {
        description: "Shows invoices and payment methods.",
        acceptanceCriteria: ["Invoices list the amount charged"],
      }),
    ]),
  ];
}

const ZONES = {
  zones: [
    {
      id: "rex-task-selection",
      name: "Rex Task Selection",
      description: "Chooses the next task",
      files: ["packages/rex/src/core/next-task.ts", "packages/rex/src/core/ready.ts", "packages/rex/tests/unit/core/next-task.test.ts"],
    },
    { id: "web-viewer", name: "Web Viewer", description: "The dashboard", files: ["packages/web/src/viewer/graph.ts"] },
  ],
};

const IMPORTS = {
  edges: [
    { from: "packages/rex/tests/unit/core/next-task.test.ts", to: "packages/rex/src/core/priority.ts" },
    { from: "packages/rex/tests/unit/core/next-task.test.ts", to: "packages/rex/tests/helpers/fixture.test.ts" },
    { from: "packages/rex/src/core/next-task.ts", to: "packages/rex/src/core/tree.ts" },
  ],
};

/**
 * Create the files an analysis cites.
 *
 * Evidence is filtered to paths that still exist, so a fixture that only
 * names a file in zones.json now yields nothing — which is the point: a
 * stale analysis must not put deleted files into a capability spec.
 */
async function writeSourceFiles(dir: string, paths: readonly string[]): Promise<void> {
  for (const rel of paths) {
    const full = join(dir, rel);
    await mkdir(join(full, ".."), { recursive: true });
    await writeFile(full, "// fixture\n", "utf-8");
  }
}

/** Every path the fixtures above cite. */
const CITED_FILES = [
  ...ZONES.zones.flatMap((z) => z.files),
  ...IMPORTS.edges.flatMap((e) => [e.from, e.to]),
  ...TEST_FILES,
];

async function writeAnalysis(dir: string, files: Record<string, unknown>): Promise<void> {
  const svDir = join(dir, ".sourcevision");
  await mkdir(svDir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    await writeFile(join(svDir, name), JSON.stringify(body), "utf-8");
  }
}

describe("readCapabilityCodeFiles", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "rex-code-files-"));
  });

  afterEach(async () => {
    await removeTempDir(tempDir);
  });

  it("collects trailer and compressed run commits without dropping evidence for an unavailable SHA", async () => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: tempDir, encoding: "utf-8" }).trim();
    git("init", "--initial-branch=main");
    await writeFile(join(tempDir, "ledger.ts"), "export const total = 1;\n");
    git("add", "ledger.ts");
    git("commit", "-m", "Build ledger\n\nN-DX-Item: 11111111-1111-4111-8111-111111111111");
    const sha = git("rev-parse", "HEAD");
    await mkdir(join(tempDir, ".hench/runs"), { recursive: true });
    await writeFile(join(tempDir, ".hench/runs/run.json.gz"), gzipSync(JSON.stringify({ taskId: "run-task", commits: [{ sha }, { sha: "f".repeat(40) }] })));
    const files = await readCommitCodeFiles(tempDir);
    expect(files["11111111-1111-4111-8111-111111111111"]).toEqual(["ledger.ts"]);
    expect(files["run-task"]).toEqual(["ledger.ts"]);
  });

  /** One commit carrying `id` as its N-DX-Item trailer and touching `files`. */
  async function commitFor(id: string, files: Record<string, string>): Promise<void> {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: tempDir, encoding: "utf-8" }).trim();
    if (!existsSync(join(tempDir, ".git"))) git("init", "--initial-branch=main");
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(tempDir, path)), { recursive: true });
      await writeFile(join(tempDir, path), content);
    }
    git("add", "-A");
    git("commit", "-m", `Work on ${id}\n\nN-DX-Item: ${id}`);
  }

  it("drops lockfiles, manifests, changelogs, changesets and tool state from commit evidence", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    await commitFor(id, {
      "src/ledger.ts": "export const total = 1;\n",
      "package.json": "{}\n",
      "pnpm-lock.yaml": "lockfileVersion: 9\n",
      "CHANGELOG.md": "# Changes\n",
      ".changeset/ledger.md": "---\n---\n",
      ".rex/prd_tree/ledger/index.md": "# Ledger\n",
      "packages/app/package.json": "{}\n",
    });
    expect((await readCommitCodeFiles(tempDir))[id]).toEqual(["src/ledger.ts"]);
  });

  it("collects evidence only for the ids it is asked about", async () => {
    const inTree = "11111111-1111-4111-8111-111111111111";
    const elsewhere = "22222222-2222-4222-8222-222222222222";
    await commitFor(inTree, { "src/a.ts": "a\n" });
    await commitFor(elsewhere, { "src/b.ts": "b\n" });
    const files = await readCommitCodeFiles(tempDir, { items: [item("epic", "Ledger", [{ ...item("task", "Build it"), id: inTree }])] });
    expect(Object.keys(files)).toEqual([inTree]);
  });

  it("drops a file most items' histories share, keeping each item's own files", async () => {
    const ids = ["a", "b", "c", "d", "e"].map((c) => `${c.repeat(8)}-1111-4111-8111-111111111111`);
    for (const [n, id] of ids.entries()) {
      await commitFor(id, { [`src/own-${n}.ts`]: `${n}\n`, "src/index.ts": `export * from "./own-${n}.js";\n` });
    }
    const files = await readCommitCodeFiles(tempDir);
    for (const [n, id] of ids.entries()) expect(files[id]).toEqual([`src/own-${n}.ts`]);
  });


  it("builds the map from zones and the files a capability's tests exercise, and the drafter's specs carry it", async () => {
    await writeAnalysis(tempDir, { "zones.json": ZONES, "imports.json": IMPORTS });
    await writeSourceFiles(tempDir, CITED_FILES);
    const items = tree();

    const codeFiles = await readCapabilityCodeFiles(tempDir, items, { testFiles: TEST_FILES });

    const selection = items[0]!.children![0]!.id;
    expect(codeFiles[selection]).toEqual([
      // From the matching zone, its own test file dropped…
      "packages/rex/src/core/next-task.ts",
      // …plus what that test imports, the test it imports dropped.
      "packages/rex/src/core/priority.ts",
      "packages/rex/src/core/ready.ts",
    ]);
    // No zone and no test names the other capability.
    expect(codeFiles[items[0]!.children![1]!.id]).toBeUndefined();

    const specs = draftCapabilitySpecs(classifyV1Tree(items), items, { testFiles: TEST_FILES, codeFiles });
    expect(specs.find((s) => s.title === "Task selection")!.codeFiles).toEqual(codeFiles[selection]);
    expect(specs.find((s) => s.title === "Billing portal")!.codeFiles).toEqual([]);
  });

  it("returns an empty map with no .sourcevision directory, leaving the plan unchanged", async () => {
    const items = tree();

    const codeFiles = await readCapabilityCodeFiles(tempDir, items, { testFiles: TEST_FILES });

    expect(codeFiles).toEqual({});
    const withReader = draftCapabilitySpecs(classifyV1Tree(items), items, { testFiles: TEST_FILES, codeFiles });
    const without = draftCapabilitySpecs(classifyV1Tree(items), items, { testFiles: TEST_FILES });
    expect(withReader).toEqual(without);
    expect(withReader.every((s) => s.codeFiles.length === 0)).toBe(true);
  });

  it("reads the legacy flat zone array and survives a missing imports.json", async () => {
    await writeAnalysis(tempDir, { "zones.json": ZONES.zones });
    await writeSourceFiles(tempDir, CITED_FILES);
    const items = tree();

    const codeFiles = await readCapabilityCodeFiles(tempDir, items, { testFiles: TEST_FILES });

    expect(codeFiles[items[0]!.children![0]!.id]).toEqual(["packages/rex/src/core/next-task.ts", "packages/rex/src/core/ready.ts"]);
  });

  it("drops a zone tie too wide to name one capability", async () => {
    const generic = {
      zones: [
        { id: "a-task-selection", name: "Task Selection A", files: ["a.ts"] },
        { id: "b-task-selection", name: "Task Selection B", files: ["b.ts"] },
        { id: "c-task-selection", name: "Task Selection C", files: ["c.ts"] },
      ],
    };
    await writeAnalysis(tempDir, { "zones.json": generic });
    const items = tree();

    const codeFiles = await readCapabilityCodeFiles(tempDir, items, { testFiles: TEST_FILES });

    expect(codeFiles[items[0]!.children![0]!.id]).toBeUndefined();
  });

  it("matches a zone on the title alone, so criteria words cannot reach an unrelated zone", async () => {
    await writeAnalysis(tempDir, {
      "zones.json": { zones: [{ id: "web-import-graph", name: "Import Graph", files: ["packages/web/src/viewer/views/import-graph/model.ts"] }] },
    });
    const items = [
      item("epic", "Sourcevision", [
        item("feature", "Zone detection", [], "completed", { acceptanceCriteria: ["Zones are detected from the import graph"] }),
      ]),
    ];

    const codeFiles = await readCapabilityCodeFiles(tempDir, items, { testFiles: TEST_FILES });

    expect(codeFiles[items[0]!.children![0]!.id]).toBeUndefined();
  });

  it("caps the files one capability carries, keeping the paths that name it", async () => {
    const wide = {
      zones: [
        {
          id: "rex-task-selection",
          name: "Rex Task Selection",
          files: [...Array(10).keys()].map((i) => `packages/rex/src/other/file-${i}.ts`).concat("packages/rex/src/core/selection.ts"),
        },
      ],
    };
    await writeAnalysis(tempDir, { "zones.json": wide });
    await writeSourceFiles(tempDir, wide.zones[0]!.files);
    const items = tree();

    const codeFiles = await readCapabilityCodeFiles(tempDir, items, { testFiles: TEST_FILES, maxFiles: 2 });

    const files = codeFiles[items[0]!.children![0]!.id]!;
    expect(files).toHaveLength(2);
    expect(files).toContain("packages/rex/src/core/selection.ts");
  });

  it("drops files the analysis still lists but the repository no longer has", async () => {
    // The defect: a zone keeps citing a deleted file, and the spec presents it
    // as current. Worse, one surviving file suppressed the drafter's "confirm
    // this capability still exists" note, so the staleness hid itself.
    await writeAnalysis(tempDir, { "zones.json": ZONES, "imports.json": IMPORTS });
    await writeSourceFiles(
      tempDir,
      CITED_FILES.filter((f) => f !== "packages/rex/src/core/ready.ts"),
    );

    const codeFiles = await readCapabilityCodeFiles(tempDir, tree(), { testFiles: TEST_FILES });
    const evidenced = Object.values(codeFiles).flat();
    expect(evidenced).not.toContain("packages/rex/src/core/ready.ts");
    expect(evidenced).toContain("packages/rex/src/core/next-task.ts");
  });

  it("yields nothing when every cited file is gone", async () => {
    await writeAnalysis(tempDir, { "zones.json": ZONES, "imports.json": IMPORTS });
    // No source files written at all: the analysis describes a tree that moved on.
    expect(await readCapabilityCodeFiles(tempDir, tree(), { testFiles: TEST_FILES })).toEqual({});
  });

  it("separates no analysis from an analysis that matched nothing", async () => {
    // Both produce empty evidence, and the operator's next step differs:
    // run `ndx analyze`, versus the analysis is there and scored nothing.
    const absent = await readCodeEvidence(tempDir, tree(), { testFiles: TEST_FILES });
    expect(absent).toEqual({ files: {}, analysisPresent: false });

    await writeAnalysis(tempDir, { "zones.json": { zones: [] }, "imports.json": { edges: [] } });
    const empty = await readCodeEvidence(tempDir, tree(), { testFiles: TEST_FILES });
    expect(empty.analysisPresent).toBe(true);
    expect(empty.files).toEqual({});
  });

  it("survives a null entry in zones or edges", async () => {
    // This module promises never to fail the plan over a malformed analysis.
    await writeAnalysis(tempDir, {
      "zones.json": { zones: [null, ...ZONES.zones] },
      "imports.json": { edges: [null, ...IMPORTS.edges] },
    });
    await writeSourceFiles(tempDir, CITED_FILES);

    const codeFiles = await readCapabilityCodeFiles(tempDir, tree(), { testFiles: TEST_FILES });
    expect(Object.values(codeFiles).flat()).toContain("packages/rex/src/core/next-task.ts");
  });

});
