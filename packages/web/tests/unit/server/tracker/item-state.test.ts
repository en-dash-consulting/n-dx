import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { readTrackerItemStates, refreshTrackerItemStates } from "../../../../src/server/tracker/item-state.js";
import type { TrackerMapping } from "../../../../src/server/tracker/server-profiles.js";
import { removeTestDir } from "../../../helpers/server-route-test-support.js";

const mapping = {
  readTool: "get_work_item",
  itemIdProperty: "workItemId",
  readStatusProperty: "status",
} as TrackerMapping;

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tracker-item-state-"));
});

afterEach(async () => {
  await removeTestDir(root);
});

describe("refreshTrackerItemStates", () => {
  it("records an item whose read throws something unexpected as a failed read, and still reads the rest", async () => {
    let clock = Date.parse("2026-11-05T12:00:00.000Z");
    const service = {
      async callTool(_connection: string, _tool: string, args: Record<string, unknown>): Promise<CallToolResult> {
        // A reply the client cannot parse surfaces as a plain error, not an McpError.
        if (args.workItemId === "WM-1") throw new Error("the reply did not parse");
        return { content: [{ type: "text", text: JSON.stringify({ status: "done" }) }] };
      },
    };
    const options = { projectDir: root, service, connection: "caos", mapping, now: () => new Date((clock += 1000)) };

    await expect(refreshTrackerItemStates(options, ["WM-1", "WM-2"], 2)).resolves.toBe(2);
    expect(readTrackerItemStates(root, "caos")).toEqual({
      "WM-1": { problem: "the reply did not parse", triedAt: "2026-11-05T12:00:01.000Z" },
      "WM-2": { state: "done", readAt: "2026-11-05T12:00:02.000Z" },
    });
  });
});
