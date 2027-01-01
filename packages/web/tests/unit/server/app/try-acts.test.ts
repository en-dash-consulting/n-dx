/**
 * The project's own app as the pages see it, and the acts that start and stop
 * it, over a stand-in for the slot it runs in. That slot with real processes is
 * in `tests/integration/server/run-slot.test.ts`.
 *
 * @see src/server/app/try-acts.ts
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActReply } from "../../../../src/shared/index.js";
import type { PlanRequests } from "../../../../src/server/app/requests.js";
import { ActRefused } from "../../../../src/server/app/refusal.js";
import { stopTrying, Trying, tryIt } from "../../../../src/server/app/try-acts.js";
import type { RunCommandStatus } from "../../../../src/server/run-slot.js";
import type { ServerContext } from "../../../../src/server/types.js";

const slot = vi.hoisted(() => ({
  status: {} as RunCommandStatus,
  stopping: null as Promise<boolean> | null,
  started: [] as string[],
  stops: 0,
  /** What each stop was kept to. */
  only: [] as unknown[],
  stopAnswers: true,
  restricted: false,
  asked: 0,
  commands: [] as { id: string; kind: string }[],
}));

vi.mock("../../../../src/server/run-slot.js", () => ({
  runStatusOf: () => slot.status,
  runStoppingIn: () => slot.stopping,
  startRun: (_: unknown, command: { id: string; kind: "run" | "build" }) => {
    slot.started.push(command.id);
    slot.status = { ...IDLE, running: true, kind: command.kind, startedAt: new Date().toISOString() };
    return slot.status;
  },
  stopsAskedIn: () => slot.stops,
  stopRun: async (_: unknown, only: unknown) => { slot.stops++; slot.only.push(only); return slot.stopAnswers; },
}));
vi.mock("../../../../src/server/trust-gate.js", () => ({ isProjectRestricted: () => { slot.asked++; return slot.restricted; } }));
vi.mock("../../../../src/server/run-command-detect.js", () => ({ detectCommands: () => slot.commands }));

const IDLE: RunCommandStatus = {
  running: false, startedAt: null, finishedAt: null, commandId: null, label: null, kind: null, output: "", exitCode: null, error: null,
  stopped: false, url: null,
};
const T0 = Date.parse("2026-12-31T10:00:00.000Z");
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const ctx = { projectDir: "/somewhere/private" } as ServerContext;
const plan = { requests: [{ node: { id: "tides" } }], owners: new Map() } as unknown as PlanRequests;
const app = (fields: Partial<RunCommandStatus>): void => { slot.status = { ...IDLE, kind: "run", startedAt: at(0), ...fields }; };
const running = (fields: Partial<RunCommandStatus> = {}): void => app({ running: true, ...fields });
const ended = (fields: Partial<RunCommandStatus> = {}, seconds = 1): void =>
  app({ finishedAt: at(seconds), exitCode: 1, error: "Exited with code 1", ...fields });
const seen = (seconds = 1) => new Trying().get(ctx, T0 + seconds * 1000);

async function refusalOf(act: Promise<ActReply>): Promise<{ status: number; reply: unknown }> {
  const err = await act.then(() => undefined, (e: unknown) => e);
  if (!(err instanceof ActRefused)) throw new Error("It was not refused");
  return { status: err.status, reply: err.reply };
}

beforeEach(() => {
  Object.assign(slot, {
    status: IDLE, stopping: null, started: [], stops: 0, only: [], stopAnswers: true, restricted: false, asked: 0,
    commands: [{ id: "npm:build", kind: "build" }, { id: "npm:dev", kind: "run" }, { id: "npm:start", kind: "run" }],
  });
});

describe("what the pages are told", () => {
  it("has nothing to offer without a command that serves the project, or in a folder that isn't trusted", () => {
    slot.commands = [{ id: "npm:build", kind: "build" }];
    expect(seen()).toEqual({ can: [] });
    slot.commands = [{ id: "npm:dev", kind: "run" }];
    slot.restricted = true;
    expect(seen()).toEqual({ can: [] });
    ended();
    expect(seen()).toEqual({ can: [] });
  });

  it("is stopped before anything was started, and after it was stopped", () => {
    expect(seen()).toEqual({ tryIt: { state: "stopped" }, can: ["try-it"] });
    ended({ stopped: true, error: null });
    expect(seen()).toEqual({ tryIt: { state: "stopped" }, can: ["try-it"] });
  });

  it("is starting until it says its address, and running with it", () => {
    running();
    expect(seen(119)).toEqual({ tryIt: { state: "starting" }, can: ["stop-trying"] });
    running({ url: "http://localhost:4000/" });
    expect(seen()).toEqual({ tryIt: { state: "running", url: "http://localhost:4000/" }, can: ["stop-trying"] });
  });

  it("is running without an address when it said none for two minutes", () => {
    running();
    expect(seen(120)).toEqual({ tryIt: { state: "running" }, can: ["stop-trying"] });
  });

  it("can still be stopped once the folder isn't trusted or the command is gone", () => {
    running();
    slot.restricted = true;
    slot.commands = [];
    expect(seen()).toEqual({ tryIt: { state: "starting" }, can: ["stop-trying"] });
  });

  it("is stopped while the dashboard runs a build, and after that failed", () => {
    slot.status = { ...IDLE, kind: "build", running: true, startedAt: at(0) };
    expect(seen()).toEqual({ tryIt: { state: "stopped" }, can: ["try-it"] });
    slot.status = { ...IDLE, kind: "build", startedAt: at(0), finishedAt: at(1), exitCode: 2, error: "Exited with code 2" };
    expect(seen().tryIt).toEqual({ state: "stopped" });
  });

  const NOT_HERE = "The program that starts it isn't on this computer.", PORT = "Something else uses its port.";
  const EARLY = "It ended before it could be opened.", LATER = "It ran for a while and then ended by itself.";
  it.each<[string, Partial<RunCommandStatus>, number, string]>([
    ["its program is missing", { exitCode: null, error: "Could not run npm: spawn npm ENOENT" }, 0, NOT_HERE],
    ["it was never started", { exitCode: null, error: "Could not start npm run dev: spawn EMFILE" }, 0, "It could not be started."],
    ["what the script starts is missing", { exitCode: 127, output: "sh: vite: command not found\n" }, 1, NOT_HERE],
    ["the same on Windows", { output: "'vite' is not recognized as an internal or external command,\r\n" }, 1, NOT_HERE],
    ["its port is taken", { output: "Error: listen EADDRINUSE: address already in use :::3000\n" }, 1, PORT],
    ["its port is taken, in Vite's words", { output: "Error: Port 5173 is already in use\n" }, 1, PORT],
    ["it only said it moved to another port", { output: "Port 3000 is in use, trying 3001\nTypeError\n" }, 1, EARLY],
    ["it ended at once", { exitCode: 7, output: "at /somewhere/private/app.js\n" }, 1, EARLY],
    ["it ended at once without an error", { exitCode: 0, error: null }, 1, EARLY],
    ["its port is taken, and it said its address first", { url: "http://localhost:4000/", output: "EADDRINUSE" }, 1, PORT],
    ["it had an address", { url: "http://localhost:4000/", output: "EADDRINUSE" }, 60, LATER],
    ["it ran for minutes", {}, 200, LATER],
  ])("says in its own words why it isn't running: %s", (_, fields, seconds, said) => {
    ended(fields, seconds);
    expect(seen()).toEqual({ tryIt: { state: "failed", said }, can: ["try-it"] });
  });

  it("asks for the folder's trust every ten seconds, however often it is read", () => {
    const trying = new Trying();
    for (const s of [0, 3, 9]) expect(trying.get(ctx, T0 + s * 1000).can).toEqual(["try-it"]);
    expect(slot.asked).toBe(1);
    slot.restricted = true;
    expect(trying.get(ctx, T0 + 10_000)).toEqual({ can: [] });
  });
});

describe("starting it", () => {
  it("starts the first command that serves the project", async () => {
    expect(await tryIt(ctx, plan, { id: "tides" })).toEqual({ ok: true });
    expect(slot.started).toEqual(["npm:dev"]);
  });

  it("is done, and starts nothing, while it runs", async () => {
    running();
    expect(await tryIt(ctx, plan, { id: "tides" })).toEqual({ ok: true });
    expect(slot.started).toEqual([]);
  });

  it("starts one for two presses at the same moment", async () => {
    const press = () => tryIt(ctx, plan, { id: "tides" });
    expect(await Promise.all([press(), press()])).toEqual([{ ok: true }, { ok: true }]);
    expect(slot.started).toEqual(["npm:dev"]);
  });

  it("refuses a request that isn't there", async () => {
    expect(await refusalOf(tryIt(ctx, plan, { id: "gone" }))).toMatchObject({ status: 404 });
    expect(slot.started).toEqual([]);
  });

  it("asks for the folder's trust at every press, and leads to it", async () => {
    await tryIt(ctx, plan, { id: "tides" });
    slot.status = IDLE;
    slot.restricted = true;
    const { status, reply } = await refusalOf(tryIt(ctx, plan, { id: "tides" }));
    expect(status).toBe(409);
    expect(reply).toMatchObject({ needs: "trust", ways: [{ label: "See what they allow", open: "/trust" }] });
    expect(slot.started).toEqual(["npm:dev"]);
  });

  it("waits for the dashboard's build, and says so", async () => {
    slot.status = { ...IDLE, kind: "build", running: true, startedAt: at(0) };
    expect((await refusalOf(tryIt(ctx, plan, { id: "tides" }))).reply).toMatchObject({
      needs: "busy", ways: [{ label: "Try again", act: "try-it", args: { id: "tides" } }],
    });
    expect(slot.started).toEqual([]);
  });

  it("is refused without a command that serves the project", async () => {
    slot.commands = [];
    expect(await refusalOf(tryIt(ctx, plan, { id: "tides" }))).toMatchObject({ status: 409 });
  });

  describe("while it is being stopped", () => {
    const stopping = () => {
      let over!: (gone: boolean) => void;
      running();
      slot.stopping = new Promise((resolve) => { over = resolve; });
      return (gone: boolean) => {
        slot.stopping = null;
        if (gone) slot.status = { ...IDLE, kind: "run", stopped: true };
        over(gone);
      };
    };

    it("starts it once the old one is gone, and only one for two presses", async () => {
      const over = stopping();
      const both = Promise.all([tryIt(ctx, plan, { id: "tides" }), tryIt(ctx, plan, { id: "tides" })]);
      expect(slot.started).toEqual([]);
      over(true);
      expect(await both).toEqual([{ ok: true }, { ok: true }]);
      expect(slot.started).toEqual(["npm:dev"]);
    });

    it.each([true, false])("is called off by a stop that comes later, and starts for a press after that (gone: %s)", async (gone) => {
      const over = stopping(), waiting = tryIt(ctx, plan, { id: "tides" });
      await stopTrying(ctx);
      over(gone);
      expect(await waiting).toEqual({ ok: true });
      expect(slot.started).toEqual([]);
      slot.status = IDLE;
      await tryIt(ctx, plan, { id: "tides" });
      expect(slot.started).toEqual(["npm:dev"]);
    });

    it("is called off by a stop that came while the plan was read", async () => {
      const pressed = slot.stops;
      await stopTrying(ctx);
      expect(await tryIt(ctx, plan, { id: "tides" }, pressed)).toEqual({ ok: true });
      expect(slot.started).toEqual([]);
    });

    it("asks for the folder's trust again after the wait", async () => {
      const over = stopping(), refused = refusalOf(tryIt(ctx, plan, { id: "tides" }));
      slot.restricted = true;
      over(true);
      expect((await refused).reply).toMatchObject({ needs: "trust" });
      expect(slot.started).toEqual([]);
    });

    it("says so when the old one could not be ended", async () => {
      const over = stopping(), refused = refusalOf(tryIt(ctx, plan, { id: "tides" }));
      over(false);
      expect((await refused).reply).toMatchObject({ ways: [{ label: "Try again", act: "try-it" }] });
      expect(slot.started).toEqual([]);
    });
  });
});

describe("stopping it", () => {
  // The slot answers for both: `tests/integration/server/run-slot.test.ts`.
  it("asks for the app to be stopped and for nothing else", async () => {
    expect(await stopTrying(ctx)).toEqual({ ok: true });
    expect(slot.only).toEqual(["run"]);
  });

  it("stops the app, also in a folder that isn't trusted", async () => {
    running();
    slot.restricted = true;
    expect(await stopTrying(ctx)).toEqual({ ok: true });
    expect(slot.stops).toBe(1);
  });

  it("says so when something could not be ended, with Try again", async () => {
    running();
    slot.stopAnswers = false;
    expect((await refusalOf(stopTrying(ctx))).reply).toEqual({
      ok: false, said: "Part of your app is still running and could not be stopped.",
      ways: [{ label: "Try again", act: "stop-trying", args: {} }],
    });
  });
});
