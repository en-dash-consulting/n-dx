/**
 * Vendor stdout decoding in spawnWithAdapter.
 *
 * A pipe delivers bytes, not characters: a multi-byte UTF-8 character can
 * arrive split across two `data` chunks. A stand-in CLI writes its output in
 * two pieces cut inside "é" and "✓", pausing between them so they reach the
 * parent as separate chunks, and the parsed line and the whole-output
 * fallback must both read the characters intact.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnWithAdapter } from "../../src/agent/lifecycle/cli-loop.js";
import type { SpawnResult } from "../../src/agent/lifecycle/cli-loop.js";
import { claudeCliAdapter } from "../../src/agent/lifecycle/adapters/claude-cli-adapter.js";

const TEXT = "Wrote café.php ✓";

/** Writes argv[2] (a file) in pieces cut at the byte offsets in argv[3..]. */
const FAKE_CLI = `
import { readFileSync } from "node:fs";
const bytes = readFileSync(process.argv[2]);
const cuts = process.argv.slice(3).map(Number);
const pieces = [];
let start = 0;
for (const cut of [...cuts, bytes.length]) { pieces.push(bytes.subarray(start, cut)); start = cut; }
const next = () => {
  const piece = pieces.shift();
  if (!piece) return;
  process.stdout.write(piece, () => setTimeout(next, 80));
};
next();
`;

/** Byte offsets that fall inside each multi-byte character of `text`. */
function cutsInsideMultiByte(output: string): number[] {
  const cuts: number[] = [];
  let offset = 0;
  for (const ch of output) {
    const size = Buffer.byteLength(ch, "utf-8");
    if (size > 1) cuts.push(offset + 1);
    offset += size;
  }
  return cuts;
}

describe("spawnWithAdapter stdout decoding", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "hench-test-stdout-utf8-"));
    await writeFile(join(dir, "fake-cli.mjs"), FAKE_CLI, "utf-8");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function replay(output: string): Promise<SpawnResult> {
    const file = join(dir, "out.txt");
    await writeFile(file, output, "utf-8");
    const cuts = cutsInsideMultiByte(output);
    expect(cuts.length).toBeGreaterThan(0);
    return spawnWithAdapter({
      adapter: claudeCliAdapter,
      spawnConfig: {
        binary: process.execPath,
        args: [join(dir, "fake-cli.mjs"), file, ...cuts.map(String)],
        env: process.env,
        stdinContent: null,
        cwd: dir,
      },
      cliBinary: process.execPath,
      cliEnv: process.env,
      cwd: dir,
      tokenMetadata: { vendor: "claude", model: "claude-sonnet-4-5" },
    });
  }

  it("keeps a character split across chunks intact on the parsed line", async () => {
    const line = JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, result: TEXT });
    const result = await replay(line + "\n");

    expect(result.summary).toBe(TEXT);
    expect(result.summary).not.toContain("�");
  }, 20_000);

  it("keeps a character split across chunks intact in the whole-output fallback", async () => {
    const result = await replay(TEXT);

    expect(result.summary).toBe(TEXT);
  }, 20_000);
});
