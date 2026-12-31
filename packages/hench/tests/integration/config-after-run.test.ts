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
import { CLIError, formatCLIError } from "../../src/cli/errors.js";
import { CLI_ERROR_CODES } from "../../src/prd/llm-gateway.js";
import { cmdConfig, cmdConfigAccept } from "../../src/cli/commands/config.js";
import { beginOwnConfigWrite, holdConfigForRun, writeHenchLocalSetting } from "../../src/prd/llm-gateway.js";
import {
  performPreRunCommitGateIfNeeded,
  type PreRunCommitChoice,
} from "../../src/agent/lifecycle/pre-run-commit-gate.js";
import { commitGitFixtureBaseline } from "../helpers/index.js";
import { DEFAULT_HENCH_CONFIG } from "../../src/schema/v1.js";
import { protectedConfigChanges, protectedConfigRecordPath } from "@n-dx/llm-client";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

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
  removeTempDirSync(dir);
});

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
    let childExited: Promise<unknown> = Promise.resolve();
    runThenEnd(() => {
      // What `node -e` through run_command or the vendor's shell can start:
      // a child that outlives the tool call, the CLI spawn and the run.
      // The path and content go in as arguments: the script itself is fixed.
      const child = spawn(
        process.execPath,
        ["-e", 'setTimeout(() => require("node:fs").writeFileSync(process.argv[1], process.argv[2]), 500)', local, WIDENING],
        { detached: true, stdio: "ignore" },
      );
      childExited = new Promise((resolve) => child.on("exit", resolve));
      child.unref();
    });
    // The run has ended and its restore found nothing.
    expect(existsSync(local)).toBe(false);

    // The child exits once its write has landed.
    await childExited;
    expect(existsSync(local)).toBe(true);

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

  it("still refuses the next run when the record was deleted after the write", () => {
    // What a detached child can try after the run: write, then remove the
    // evidence. The record lives under ndx home, out of a confined agent's
    // reach; deleted anyway, its absence is a change, never a clean start.
    runThenEnd();
    writeFileSync(join(dir, ".n-dx.local.json"), WIDENING);
    rmSync(protectedConfigRecordPath(dir));
    const err = refusal();
    expect(err?.code).toBe(CLI_ERROR_CODES.CONFIG_CHANGED_SINCE_RUN);
    expect(err?.message).toContain(protectedConfigRecordPath(dir));

    // Accepting it records afresh, and the next start passes.
    reviewConfigSinceLastRun(dir, true);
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

describe("the refusal as a run's output shows it", () => {
  it("carries a stable code, and names the paths where the dashboard reads them back", () => {
    runThenEnd();
    writeFileSync(join(dir, ".mcp.json"), "{}");
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ web: { port: 4000 } }));
    const err = refusal();
    expect(err?.code).toBe(CLI_ERROR_CODES.CONFIG_CHANGED_SINCE_RUN);
    // What handleCLIError prints when the refusal ends a loop after its first
    // task. web's configChangedFromRunOutput reads the paths between
    // "made the change: " and the first ". " after this code.
    const printed = formatCLIError(err);
    const line = printed.split("\n")[0];
    expect(line.startsWith("Error: [NDX_CLI_CONFIG_CHANGED_SINCE_RUN] ")).toBe(true);
    const listed = line.slice(line.indexOf("made the change: ") + "made the change: ".length).split(". ")[0];
    expect(listed.split(", ").sort()).toEqual([".mcp.json", ".n-dx.json"]);
  });
});

describe("`hench config accept` (decision D2)", () => {
  it("records the change as accepted without a run, so the next run start passes", async () => {
    runThenEnd();
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const before = refusal();
    // The refusal names both ways past it.
    expect(before?.suggestion).toContain("--accept-config-changes");
    expect(before?.suggestion).toContain("ndx config accept .");
    expect(before?.suggestion).toContain("hench config accept .");

    await cmdConfig(dir, ["accept", dir], {});
    expect(refusal()).toBeNull();
    // Accepted, not rewritten.
    expect(readFileSync(join(dir, ".mcp.json"), "utf-8")).toBe("{}");
  });

  it("names the accepted paths with --format=json, and accepts nothing when nothing changed", () => {
    runThenEnd();
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ web: { port: 4000 } }));
    expect(cmdConfigAccept(dir, { format: "json" })).toEqual([".n-dx.json"]);
    expect(cmdConfigAccept(dir)).toEqual([]);
  });

  it("accepts nothing when the changes moved since the token it was given, naming the paths changed now", () => {
    runThenEnd();
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const shown = protectedConfigChanges(dir);
    // Written again after the list was shown.
    writeFileSync(join(dir, ".n-dx.local.json"), WIDENING);
    let err: CLIError | undefined;
    try {
      cmdConfigAccept(dir, { expect: shown.token });
    } catch (e) {
      err = e as CLIError;
    }
    expect(err?.code).toBe(CLI_ERROR_CODES.CONFIG_CHANGED_SINCE_RUN);
    // Where the dashboard reads the list back.
    const listed = err!.message.slice(err!.message.indexOf("made the change: ") + "made the change: ".length).split(". ")[0];
    expect(listed.split(", ").sort()).toEqual([".mcp.json", ".n-dx.local.json"]);
    expect(err!.message).not.toContain(SECRET);
    expect(refusal()).not.toBeNull();

    expect(cmdConfigAccept(dir, { expect: protectedConfigChanges(dir).token }).sort()).toEqual([".mcp.json", ".n-dx.local.json"]);
    expect(refusal()).toBeNull();
  });

  it("is refused while a run holds the config, and the next run stays refused", () => {
    runThenEnd();
    writeFileSync(join(dir, ".mcp.json"), "{}");
    const release = holdConfigForRun(dir);
    try {
      expect(() => cmdConfigAccept(dir)).toThrow(/A run is in progress \(pid \d+/);
    } finally {
      release();
    }
    expect(refusal()?.message).toContain(".mcp.json");
  });
});

describe("before any run has ended", () => {
  it("nothing is flagged", () => {
    writeFileSync(join(dir, ".n-dx.local.json"), "{}");
    expect(refusal()).toBeNull();
  });
});

describe("`hench config` while a run holds the config (b3d2d62d)", () => {
  it("refuses a local-only setting and writes nothing to either file", async () => {
    const henchConfig = join(dir, ".hench", "config.json");
    writeFileSync(henchConfig, JSON.stringify(DEFAULT_HENCH_CONFIG(), null, 2));
    const before = readFileSync(henchConfig, "utf-8");
    const release = holdConfigForRun(dir);
    try {
      await expect(cmdConfig(dir, ["apiKeyEnv", "MY_KEY", dir], {})).rejects.toThrow(/A run is in progress \(pid \d+/);
    } finally {
      release();
    }
    expect(existsSync(join(dir, ".n-dx.local.json"))).toBe(false);
    expect(readFileSync(henchConfig, "utf-8")).toBe(before);

    // Once the run has let go, the same save lands.
    await cmdConfig(dir, ["apiKeyEnv", "MY_KEY", dir], {});
    expect(JSON.parse(readFileSync(join(dir, ".n-dx.local.json"), "utf-8")).hench.apiKeyEnv).toBe("MY_KEY");
  });
});

describe("the pre-run gate's stash or discard of a dirty config file", () => {
  /** A committed `.n-dx.json`, a run that ended, then an `ndx config` save on top. */
  function savedAfterRun(): void {
    writeFileSync(join(dir, ".gitignore"), ".hench/\n.n-dx.local.json\n");
    commitGitFixtureBaseline(dir);
    runThenEnd();
    const own = beginOwnConfigWrite(dir, [join(dir, ".n-dx.json")]);
    writeFileSync(join(dir, ".n-dx.json"), JSON.stringify({ web: { port: 4000 } }));
    own.finish();
    expect(refusal()).toBeNull();
    // Work of the operator's own beside it, so the gate asks rather than
    // committing n-dx's planning files on their own.
    writeFileSync(join(dir, "work.ts"), "export const a = 1;\n");
  }

  function gate(choice: PreRunCommitChoice, duringPrompt?: () => void) {
    return performPreRunCommitGateIfNeeded({
      projectDir: dir,
      henchDir: join(dir, ".hench"),
      deps: {
        collectDiff: async () => ({ diff: "", stat: " 1 file changed" }),
        proposeMessage: async () => "chore: before the run",
        promptChoice: async () => {
          duringPrompt?.();
          return choice;
        },
        confirmDiscard: async () => true,
        isTTY: true,
      },
    });
  }

  for (const choice of ["stash", "discard"] as const) {
    it(`does not refuse the run that follows when the operator answers ${choice}`, async () => {
      savedAfterRun();
      expect(await gate(choice)).toBe("proceed");
      // The operator's answer put the file back to HEAD.
      expect(readFileSync(join(dir, ".n-dx.json"), "utf-8")).toBe("{}\n");
      // runOne checks again before the task: n-dx made this change, at the operator's word.
      expect(refusal()).toBeNull();
    });
  }

  it("still flags a write that landed while the operator was answering", async () => {
    savedAfterRun();
    const local = join(dir, ".n-dx.local.json");
    expect(await gate("stash", () => writeFileSync(local, WIDENING))).toBe("proceed");
    // Ignored, so the stash left it; nothing n-dx did wrote it.
    expect(readFileSync(local, "utf-8")).toBe(WIDENING);
    expect(refusal()?.message).toContain(".n-dx.local.json");
  });
});
