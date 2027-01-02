import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { offerSandboxOff } from "../../../src/cli/sandbox-offer.js";
import { offerSlugMigration } from "../../../src/cli/slug-migration-offer.js";
import { CarefulStop } from "../../../src/process/careful-stop.js";
import { RunInterruptedError } from "../../../src/process/run-interrupt.js";

/** A `--keep-unsaved` build can ask these before its first run, and the terminal can close at each. */

/** The question that is open: nobody answers it. */
let asked: EventEmitter | undefined;

vi.mock("node:readline", async (original) => ({
  ...await original<typeof import("node:readline")>(),
  createInterface: () => (asked = Object.assign(new EventEmitter(), { question: () => {}, close: () => {} })),
}));

let stop: CarefulStop;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  stop = new CarefulStop({
    cleanUp: async () => {}, isLeft: () => false, sayLeft: () => {}, exit: () => {},
    target: new EventEmitter() as unknown as NodeJS.Process,
  });
});
afterEach(() => {
  stop.dispose();
  asked = undefined;
  vi.restoreAllMocks();
});

const QUESTIONS: ReadonlyArray<[string, () => Promise<unknown>]> = [
  ["turn the sandbox off", () => offerSandboxOff("/project", { unattended: true, gateApplies: true, nonInteractive: false }, {
    posture: { state: "unavailable", backend: "none", network: "none", source: "default" },
    isTTY: true,
    inCI: false,
    print: () => {},
    locate: () => ({ localFile: "/project/.n-dx.local.json", fileExists: false, tracked: false, snippet: "", command: "", env: "" }),
  })],
  ["rename the plan's files", () => offerSlugMigration(
    "/project",
    { migratable: true, mismatches: [] },
    { autonomous: false, assumeYes: false },
    { env: {}, isTTY: true, write: () => {}, resolveCli: () => ({ label: "rex migrate", command: "rex", args: [] }) },
  )],
];

describe("a terminal that closes at a question of a build that keeps unsaved files", () => {
  it.each(QUESTIONS)("ends it like any other stop: whether to %s", async (_what, ask) => {
    const build = stop.until(ask());
    await vi.waitFor(() => expect(asked).toBeDefined());

    // What `readline` does when it can't set up a terminal that is gone.
    asked!.emit("error", Object.assign(new Error("setRawMode EBADF"), { code: "EBADF" }));

    await expect(build).rejects.toThrow(RunInterruptedError);
  });
});
