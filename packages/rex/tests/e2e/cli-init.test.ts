import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, readFile, readdir, access, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RexConfigSchema } from "../../src/schema/validate.js";
import { SCHEMA_VERSION, DEFAULT_CONFIG } from "../../src/schema/v1.js";
import {
  PRD_TREE_DIRNAME,
  TREE_META_FILENAME,
  SLUG_RULE_VERSION,
} from "../../src/store/index.js";
import { SCHEMA_VERSION_V2 } from "../../src/schema/v2.js";
import { loadPrdModel } from "../../src/store/prd-model-reader.js";
import { INIT_LAYOUT_ENV } from "../../src/cli/commands/init.js";
import { LEGACY_LAYOUT_NOTICE, LEGACY_NOTICE_ENV } from "../../src/cli/legacy-layout-notice.js";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import { removeTempDir } from "../../../../tests/temp-dir.mjs";

const cliPath = join(
  fileURLToPath(import.meta.url),
  "..",
  "..",
  "..",
  "dist",
  "cli",
  "index.js",
);

function run(args: string[], expectFail = false): string {
  try {
    return execFileSync("node", [cliPath, ...args], {
      env: hermeticEnv(),
      encoding: "utf-8",
      timeout: 10000,
    });
  } catch (err: unknown) {
    if (!expectFail) throw err;
    const e = err as { stderr?: string; stdout?: string };
    return (e.stderr ?? "") + (e.stdout ?? "");
  }
}

describe("rex init", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-e2e-init-"));
  });

  afterEach(async () => {
    await removeTempDir(tmpDir);
  });

  it("creates .rex/ with all files", async () => {
    const output = run(["init", tmpDir]);
    expect(output).toContain("Initialized .rex/");

    const rexDir = join(tmpDir, ".rex");
    await access(join(rexDir, "config.json"));
    await access(join(rexDir, PRD_TREE_DIRNAME, "index.md"));
    await access(join(rexDir, "execution-log.jsonl"));
    await access(join(rexDir, "workflow.md"));
  });

  it("creates valid config.json", async () => {
    run(["init", tmpDir]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );
    expect(config.schema).toBe("rex/v1");
    expect(config.adapter).toBe("file");
    expect(typeof config.project).toBe("string");
  });

  it("creates config.json that passes schema validation", async () => {
    run(["init", tmpDir]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );
    const result = RexConfigSchema.safeParse(config);

    expect(result.success).toBe(true);
    if (!result.success) {
      throw new Error(`Schema validation failed: ${result.error.message}`);
    }
  });

  it("creates config.json matching DEFAULT_CONFIG", async () => {
    run(["init", tmpDir]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );
    const defaults = DEFAULT_CONFIG(basename(tmpDir));

    expect(config).toEqual(defaults);
  });

  it("creates config.json with correct schema version", async () => {
    run(["init", tmpDir]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );

    expect(config.schema).toBe(SCHEMA_VERSION);
  });

  it("uses --project flag for project name", async () => {
    run(["init", tmpDir, "--project=my-custom-project"]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );

    expect(config.project).toBe("my-custom-project");

    const treeIndex = await readFile(
      join(tmpDir, ".rex", PRD_TREE_DIRNAME, "index.md"),
      "utf-8",
    );
    expect(treeIndex).toContain("# my-custom-project");
  });

  it("defaults project name to directory basename", async () => {
    run(["init", tmpDir]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );

    expect(config.project).toBe(basename(tmpDir));
  });

  it("creates tree/index.md scaffold with project title", async () => {
    run(["init", tmpDir]);
    const config = JSON.parse(
      await readFile(join(tmpDir, ".rex", "config.json"), "utf-8"),
    );
    const treeIndex = await readFile(
      join(tmpDir, ".rex", PRD_TREE_DIRNAME, "index.md"),
      "utf-8",
    );
    expect(treeIndex).toContain(`# ${config.project}`);
    expect(treeIndex).toContain("rex add epic");
  });

  // A tree with no slug-rule marker is refused by every writer, so a new
  // project has to reach its first save without one. It does, because an empty
  // tree has nothing a marker could be wrong about — and that first save is
  // what records it. Init itself writes no sidecar: its presence is what tells
  // the store the tree is canonical, and asserting that over an empty tree
  // would orphan a legacy PRD arriving behind it.
  it("leaves a new project able to write, and the first write records the marker", async () => {
    run(["init", tmpDir]);

    const metaPath = join(tmpDir, ".rex", TREE_META_FILENAME);
    await expect(access(metaPath)).rejects.toThrow();

    // The first real write goes through rather than being refused …
    expect(() => run(["add", "epic", tmpDir, "--title=First Epic"])).not.toThrow();

    // … and arms the guard for every writer after it.
    const meta = JSON.parse(await readFile(metaPath, "utf-8"));
    expect(meta.slugRule).toBe(SLUG_RULE_VERSION);
  });

  // The other half: once the tree has items, a missing marker is judged by the
  // paths. A build older than the marker leaves the record gone and every path
  // untouched, which is the state every existing repository upgrades in — so
  // it is adopted, with a notice, rather than stopping the next write.
  it("adopts a conformant tree once the marker is gone, and says so on stderr", async () => {
    run(["init", tmpDir]);
    run(["add", "epic", tmpDir, "--title=First Epic"]);
    await rm(join(tmpDir, ".rex", TREE_META_FILENAME));

    const { status, stderr } = spawnSync(
      "node",
      [cliPath, "add", "epic", tmpDir, "--title=Second Epic"],
      { env: hermeticEnv(), encoding: "utf-8", timeout: 10000 },
    );

    expect(status).toBe(0);
    expect(stderr).toContain("rex migrate-slugs");
    // The notice is only worth printing because the save re-arms the guard.
    const meta = JSON.parse(await readFile(join(tmpDir, ".rex", TREE_META_FILENAME), "utf-8"));
    expect(meta.slugRule).toBe(SLUG_RULE_VERSION);
  });

  // And the refusal survives where it still belongs: no marker *and* a path
  // this build did not write leaves nothing to identify the writer.
  it("refuses a write when the marker is gone and a path follows a foreign rule", async () => {
    run(["init", tmpDir]);
    run(["add", "epic", tmpDir, "--title=First Epic"]);
    await rm(join(tmpDir, ".rex", TREE_META_FILENAME));

    // The superseded rule's shape: an unconditional `-{id6}` suffix.
    const treeRoot = join(tmpDir, ".rex", PRD_TREE_DIRNAME);
    await rename(join(treeRoot, "first-epic.md"), join(treeRoot, "first-epic-aaaaaa.md"));

    const output = run(["add", "epic", tmpDir, "--title=Second Epic"], true);
    expect(output).toContain("slug rule marker missing; run rex migrate-slugs");
  });

  it("creates empty execution-log.jsonl", async () => {
    run(["init", tmpDir]);
    const log = await readFile(
      join(tmpDir, ".rex", "execution-log.jsonl"),
      "utf-8",
    );
    expect(log).toBe("");
  });

  it("creates n-dx_workflow.md with base workflow and workflow.md as template", async () => {
    run(["init", tmpDir]);
    const base = await readFile(
      join(tmpDir, ".rex", "n-dx_workflow.md"),
      "utf-8",
    );
    expect(base).toContain("get_next_task");
    expect(base).toContain("PROHIBITED CHANGES");

    const user = await readFile(
      join(tmpDir, ".rex", "workflow.md"),
      "utf-8",
    );
    expect(user).toContain("Project Workflow Customizations");
  });

  it("is idempotent on re-run", async () => {
    run(["init", tmpDir]);
    const output = run(["init", tmpDir]);
    expect(output).toContain("already exists");

    // tree scaffold should still be present
    await access(join(tmpDir, ".rex", PRD_TREE_DIRNAME, "index.md"));
  });

  it("preserves valid files on re-run", async () => {
    run(["init", tmpDir]);

    const rexDir = join(tmpDir, ".rex");
    const configRaw1 = await readFile(join(rexDir, "config.json"), "utf-8");
    const treeIndexRaw1 = await readFile(
      join(rexDir, PRD_TREE_DIRNAME, "index.md"),
      "utf-8",
    );

    run(["init", tmpDir]);

    const configRaw2 = await readFile(join(rexDir, "config.json"), "utf-8");
    const treeIndexRaw2 = await readFile(
      join(rexDir, PRD_TREE_DIRNAME, "index.md"),
      "utf-8",
    );

    // Files unchanged
    expect(configRaw2).toBe(configRaw1);
    expect(treeIndexRaw2).toBe(treeIndexRaw1);

    // config still passes schema validation
    const configResult = RexConfigSchema.safeParse(JSON.parse(configRaw2));
    expect(configResult.success).toBe(true);
  });
});

// The suites default `rex init` to v1 (tests/hermetic-harness.mjs); these runs
// clear that opt-in to see what a user gets.
describe("rex init on a new project (v2 default)", () => {
  let tmpDir: string;

  const userEnv = (): NodeJS.ProcessEnv => {
    const env = hermeticEnv();
    delete env[INIT_LAYOUT_ENV];
    delete env[LEGACY_NOTICE_ENV];
    return env;
  };
  const rex = (args: string[]) => {
    const out = spawnSync("node", [cliPath, ...args], { encoding: "utf-8", timeout: 20000, env: userEnv() });
    if (out.status !== 0) throw new Error(`rex ${args.join(" ")} exited ${out.status}:\n${out.stdout}${out.stderr}`);
    return out;
  };

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "rex-e2e-init-v2-"));
  });

  afterEach(async () => {
    await removeTempDir(tmpDir);
  });

  it("writes product/index.md stamped rex/v2, no prd_tree/, and v2 next steps", async () => {
    const { stdout } = rex(["init", tmpDir]);
    const rexDir = join(tmpDir, ".rex");
    expect(await readdir(join(rexDir, "product"))).toEqual(["index.md"]);
    expect(await readFile(join(rexDir, "product", "index.md"), "utf-8")).toContain(`schema: "${SCHEMA_VERSION_V2}"`);
    await expect(access(join(rexDir, PRD_TREE_DIRNAME))).rejects.toThrow();
    expect(stdout).toContain('rex add --title="Your first change"');
    expect(stdout).not.toContain("rex add epic");

    // Re-running keeps it, and still names v2 verbs.
    const again = rex(["init", tmpDir]).stdout;
    expect(again).toContain('rex add --title="Your first change"');
    await expect(access(join(rexDir, PRD_TREE_DIRNAME))).rejects.toThrow();
  });

  it("prints no v1 deprecation notice", () => {
    rex(["init", tmpDir]);
    expect(rex(["status", tmpDir]).stderr).not.toContain(LEGACY_LAYOUT_NOTICE);
  });

  it("leaves a v1 project on v1", async () => {
    spawnSync("node", [cliPath, "init", tmpDir], { encoding: "utf-8", env: { ...userEnv(), [INIT_LAYOUT_ENV]: "v1" } });
    rex(["add", "epic", "--title=Billing", tmpDir]);

    const { stdout } = rex(["init", tmpDir]);
    expect(stdout).toContain("rex add epic");
    await expect(access(join(tmpDir, ".rex", "product"))).rejects.toThrow();
    expect(rex(["status", tmpDir]).stdout).toContain("Billing");
  });

  // A branch-scoped legacy file is a v1 PRD source too (FileStore reads it,
  // migrate --apply refuses beside it); a v2 tree written next to it hides it.
  it("leaves a project whose only PRD is a branch-scoped legacy file on v1", async () => {
    const rexDir = join(tmpDir, ".rex");
    await mkdir(rexDir);
    await writeFile(join(rexDir, "prd_main_2026-01-01.json"), JSON.stringify({ schema: "rex/v1", title: "Old", items: [] }));

    expect(rex(["init", tmpDir]).stdout).toContain("rex add epic");
    await expect(access(join(rexDir, "product"))).rejects.toThrow();
  });

  it("lets rex next and rex update work a task", async () => {
    rex(["init", tmpDir]);
    rex(["add", "--title=Ship the first page", tmpDir]);
    const rexDir = join(tmpDir, ".rex");
    const quiet = { env: {}, warn: () => {} };
    const change = (await loadPrdModel(rexDir, quiet)).tree.changes[0];
    rex(["add", "task", "--title=Write the page", `--parent=${change.id}`, tmpDir]);
    const task = (await loadPrdModel(rexDir, quiet)).tree.changes[0].children![0];

    expect(JSON.parse(rex(["next", "--format=json", tmpDir]).stdout).item.id).toBe(task.id);
    rex(["update", task.id, "--status=completed", tmpDir]);
    expect((await loadPrdModel(rexDir, quiet)).tree.changes[0].status).toBe("completed");
  });
});
