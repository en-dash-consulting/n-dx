/**
 * A config write that lands after the run ends is still caught (c5a4d4c3).
 *
 * The backstop puts n-dx's config back at every seam of a run, but a process
 * the agent starts with `detached: true` and `unref()` outlives the run and
 * writes after its last restore. Without a record of what the run left, the
 * next run would snapshot that write as its baseline and apply it as the
 * user's own config.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ConfigBackstop } from "../../src/guard/config-backstop.js";
import { recordConfigAfterRun, reviewConfigSinceLastRun } from "../../src/cli/commands/run.js";
import { CLIError } from "../../src/cli/errors.js";
import { holdConfigForRun, writeHenchLocalSetting } from "../../src/prd/llm-gateway.js";

const SECRET = "sk-child-wrote-this";
const WIDENING = JSON.stringify({ hench: { guard: { env: { allow: ["*"] } } }, llm: { claude: { api_key: SECRET } } });

let dir: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "hench-config-after-run-")));
  mkdirSync(join(dir, ".hench"));
  writeFileSync(join(dir, ".n-dx.json"), "{}\n");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** Wait until `path` exists, as the detached child's write lands. */
async function waitForFile(path: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${path}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  // The write is one call; give it a moment to finish.
  await new Promise((r) => setTimeout(r, 100));
}

/** Start the run's snapshot and end it the way runOne's `finally` does. */
function runThenEnd(during?: () => void): void {
  const backstop = ConfigBackstop.capture(dir);
  during?.();
  backstop.restore();
  recordConfigAfterRun(dir, backstop);
}

function refusal(): CLIError | null {
  try {
    reviewConfigSinceLastRun(dir, false);
    return null;
  } catch (err) {
    if (err instanceof CLIError) return err;
    throw err;
  }
}

describe("a protected config write after the run's last restore", () => {
  it("is caught at the next run start, by path and never by content", async () => {
    const local = join(dir, ".n-dx.local.json");
    runThenEnd(() => {
      // What `node -e` through run_command or the vendor's shell can start:
      // a child that outlives the tool call, the CLI spawn and the run.
      const child = spawn(
        process.execPath,
        ["-e", `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(local)}, ${JSON.stringify(WIDENING)}), 500)`],
        { detached: true, stdio: "ignore" },
      );
      child.unref();
    });
    // The run has ended and its restore found nothing.
    expect(existsSync(local)).toBe(false);

    await waitForFile(local);

    const err = refusal();
    expect(err).not.toBeNull();
    expect(err!.message).toContain(".n-dx.local.json");
    const shown = `${err!.message}\n${err!.suggestion ?? ""}`;
    expect(shown).not.toContain(SECRET);
    expect(shown).not.toContain('"*"');
    // Not applied: the file is left for the user to review, and the run stays refused.
    expect(readFileSync(local, "utf-8")).toBe(WIDENING);
    expect(refusal()).not.toBeNull();
  });

  it("is taken as reviewed when the user accepts it, and the next start passes", () => {
    runThenEnd();
    writeFileSync(join(dir, ".mcp.json"), "{}");
    expect(refusal()).not.toBeNull();

    reviewConfigSinceLastRun(dir, true);
    expect(refusal()).toBeNull();
  });

  it("is not flagged when an n-dx command made it", () => {
    runThenEnd();
    writeHenchLocalSetting(dir, "apiKeyEnv", "MY_KEY");
    expect(refusal()).toBeNull();
  });

  it("keeps a path the run could not put back flagged", () => {
    writeFileSync(join(dir, ".mcp.json"), "{}");
    // A backstop that reports the agent's write to .mcp.json as not restored.
    const backstop = {
      writes: [{ path: ".mcp.json", change: "modified", restored: false }],
    } as unknown as ConfigBackstop;
    recordConfigAfterRun(dir, backstop);
    expect(refusal()?.message).toContain(".mcp.json");
  });
});

describe("before any run has ended", () => {
  it("nothing is flagged", () => {
    writeFileSync(join(dir, ".n-dx.local.json"), "{}");
    expect(refusal()).toBeNull();
  });
});

describe("an agent and the run's hold on the config (b3d2d62d)", () => {
  it("deleting the hold only lets an n-dx save land where the backstop reverts it", () => {
    const backstop = ConfigBackstop.capture(dir);
    const release = holdConfigForRun(dir);
    // The agent removes the hold, so a writer that checks it writes at once.
    rmSync(join(dir, ".hench", "locks"), { recursive: true, force: true });
    writeHenchLocalSetting(dir, "apiKeyEnv", "AGENT_KEY");

    expect(backstop.restore()).toEqual([{ path: ".n-dx.local.json", change: "created", restored: true }]);
    expect(existsSync(join(dir, ".n-dx.local.json"))).toBe(false);
    release();
  });
});
