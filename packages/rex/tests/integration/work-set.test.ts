/**
 * Branch work sets on a real v2 tree: assign and unassign write `delivery`
 * through the PRD transaction, and the model reader reads it back.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assignToBranch, readWorkSet, unassignFromBranch, WorkSetError } from "../../src/core/work-set.js";
import { handleMergeItems } from "../../src/cli/mcp-tools/merge-items.js";
import { handleMoveItem } from "../../src/cli/mcp-tools/move-item.js";
import { indexTree } from "../../src/schema/v2-rules.js";
import { resolveStore } from "../../src/store/index.js";
import { loadPrdModel } from "../../src/store/prd-model-reader.js";
import { FIXTURE_CHANGE, FIXTURE_TASK, copyV2Fixture } from "../helpers/v2-fixture.js";

let root: string;
let rexDir: string;
const changeState = () => readFile(join(rexDir, "changes", "add-apple-pay", "state.yaml"), "utf-8");

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rex-work-set-"));
  rexDir = await copyV2Fixture(join(root, ".rex"), "lf");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("work sets on a v2 tree", () => {
  it("assigns a change's open task to a branch, reads it back, and unassigns it", async () => {
    const report = await assignToBranch(rexDir, [FIXTURE_CHANGE], "feat/apple-pay");
    expect(report.assigned).toEqual([FIXTURE_TASK]);
    expect(await changeState()).toContain(`    delivery: {"branch":"feat/apple-pay"}\n`);

    const { tree } = await loadPrdModel(rexDir);
    expect(readWorkSet(tree, "feat/apple-pay")).toEqual({ branch: "feat/apple-pay", ids: [FIXTURE_TASK], hasAssignments: true, earlier: [] });

    await expect(assignToBranch(rexDir, [FIXTURE_TASK], "feat/other")).rejects.toThrow(WorkSetError);
    expect(await changeState()).not.toContain("feat/other");

    const removed = await unassignFromBranch(rexDir, [FIXTURE_CHANGE]);
    expect(removed.removed).toEqual([{ id: FIXTURE_TASK, from: "feat/apple-pay" }]);
    expect(await changeState()).not.toContain("delivery");
  });
});

const OTHER_CHANGE = "c0000000-0000-4000-8000-0000000000b1";
const OTHER_TASK = "c0000000-0000-4000-8000-0000000000b2";

/** A second change, "Pay again", with one task; `state` is its state.yaml rows. */
async function writeOtherChange(state: string): Promise<void> {
  const dir = join(rexDir, "changes", "pay-again");
  await mkdir(dir);
  await writeFile(
    join(dir, "index.md"),
    `---\nid: "${OTHER_CHANGE}"\ntype: "change"\ntitle: "Pay again"\nslug: "pay-again"\ntouches: ["a0000000-0000-4000-8000-000000000002"]\n---\n`,
  );
  await writeFile(join(dir, "fix-the-form.md"), `---\nid: "${OTHER_TASK}"\ntype: "task"\ntitle: "Fix the form"\nslug: "fix-the-form"\n---\n`);
  await writeFile(join(dir, "state.yaml"), `schema: "rex/v2"\nitems:\n${state}`);
}

const workSet = async (branch: string) => readWorkSet((await loadPrdModel(rexDir)).tree, branch).ids;
const deliveryOf = async (id: string) => indexTree((await loadPrdModel(rexDir)).tree).resolve(id)?.delivery;

describe("restructuring keeps each task's branch", () => {
  beforeEach(async () => {
    await writeFile(join(rexDir, "config.json"), JSON.stringify({ schema: "rex/v1", project: "shop", adapter: "file" }));
  });

  it("merge_items keeps the branch a task inherited from the absorbed change, and the work set lists the same tasks", async () => {
    await writeOtherChange(`  "${OTHER_CHANGE}":\n    delivery: {"branch":"feat/pay"}\n`);
    expect(await workSet("feat/pay")).toEqual([OTHER_TASK]);

    const result = await handleMergeItems(await resolveStore(rexDir), rexDir, { sourceIds: [FIXTURE_CHANGE, OTHER_CHANGE], targetId: FIXTURE_CHANGE });

    expect(result.isError).toBeFalsy();
    expect(await workSet("feat/pay")).toEqual([OTHER_TASK]);
    expect(await deliveryOf(OTHER_TASK)).toEqual({ branch: "feat/pay" });
    expect(await deliveryOf(FIXTURE_CHANGE)).toBeUndefined();
  });

  it("move_item keeps a task's own branch under a change on no branch", async () => {
    await writeOtherChange(`  "${OTHER_TASK}":\n    delivery: {"branch":"feat/pay"}\n`);

    const result = await handleMoveItem(await resolveStore(rexDir), rexDir, { id: OTHER_TASK, parentId: FIXTURE_CHANGE });

    expect(result.isError).toBeFalsy();
    expect(await deliveryOf(OTHER_TASK)).toEqual({ branch: "feat/pay" });
    expect(await workSet("feat/pay")).toEqual([OTHER_TASK]);
  });

  it("move_item puts a task with no branch of its own on its new change's branch", async () => {
    await writeOtherChange(`  "${OTHER_CHANGE}":\n    delivery: {"branch":"feat/pay"}\n`);

    const result = await handleMoveItem(await resolveStore(rexDir), rexDir, { id: FIXTURE_TASK, parentId: OTHER_CHANGE });

    expect(result.isError).toBeFalsy();
    expect(await deliveryOf(FIXTURE_TASK)).toBeUndefined();
    expect(await workSet("feat/pay")).toEqual([OTHER_TASK, FIXTURE_TASK]);
  });
});
