/**
 * The project's own app, really started and really ended: by its button, twice,
 * after the command that started it is gone, when it won't listen, and when
 * n-dx's server is ended or killed.
 *
 * Every app here is a small server on a port of its own. It holds a connection
 * to a probe (`helpers/stand-in-liveness.ts`) for as long as it lives, which is
 * how a test sees that it is gone and how one that failed ends it.
 *
 * @see src/server/run-slot.ts
 * @see src/server/run-keeper.ts
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ActReply, AppState, TryIt } from "../../../src/shared/index.js";
import { dropAppGroups } from "../../../src/server/app/app-groups.js";
import { handleAppActRoute } from "../../../src/server/app/routes-app-act.js";
import { handleAppStateRoute } from "../../../src/server/app/routes-app-state.js";
import type { DetectedCommand } from "../../../src/server/run-command-detect.js";
import {
  dropRun, resetRunCommandJobs, runStatusOf, runStoppingIn, shutdownRunCommands, startRun, stopRun, stopsAskedIn,
} from "../../../src/server/run-slot.js";
import { noteReader } from "../../../src/server/run-notes.js";
import { Trying } from "../../../src/server/app/try-acts.js";
import { refreshPRDCache } from "../../../src/server/start.js";
import type { ServerContext } from "../../../src/server/types.js";
import { assertFreshServerBuild } from "../../helpers/built-server-guard.js";
import { startRouteTestServer } from "../../helpers/server-route-test-support.js";
import { standInReportScript, startLivenessProbe, type LivenessProbe } from "../../helpers/stand-in-liveness.js";
import { removeTempDir } from "../../helpers/temp-dir.js";

/** While set, what a killed keeper left can't be ended. Nothing real holds out against SIGKILL. */
const held = vi.hoisted(() => ({ out: false }));
vi.mock("../../../src/server/run-group.js", async (original) => {
  const actual = await original<typeof import("../../../src/server/run-group.js")>();
  return { ...actual, endGroup: async (pid: number) => !held.out && actual.endGroup(pid) };
});

const WEB = resolve(__dirname, "../../..");
const FIXTURE = resolve(WEB, "../rex/tests/fixtures/v2-tree");
const CHANGE = "c0000000-0000-4000-8000-000000000001";
const WITHIN = { timeout: 20_000, interval: 50 };

let dir: string;
let ctx: ServerContext;
let probe: LivenessProbe;

beforeAll(() => assertFreshServerBuild());

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "run-slot-"));
  ctx = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
  probe = await startLivenessProbe();
  for (const [name, value] of Object.entries(probe.env)) vi.stubEnv(name, value);
});

afterEach(async () => {
  held.out = false;
  try {
    await probe.stopSurvivors(10_000);
    await shutdownRunCommands();
  } finally {
    await probe.close();
    vi.unstubAllEnvs();
    resetRunCommandJobs();
    dropAppGroups(ctx);
    await removeTempDir(dir);
  }
});

/** A server that says its address once it listens. `first` runs before anything else in it. */
function writeApp(name: string, first = ""): string {
  const file = `${name}.cjs`;
  writeFileSync(join(dir, file), `${first}
    require("node:http").createServer((_, res) => res.end("hello")).listen(0, "127.0.0.1", function () {
      console.log("Ready on http://127.0.0.1:" + this.address().port + "/");
      ${standInReportScript(name)}
    });`);
  return file;
}
/** A command that starts \`file\` and ends right away, before it. */
function writeStarter(file: string, stdio: "inherit" | "ignore"): string {
  writeFileSync(join(dir, "starter.cjs"), `
    require("node:child_process").spawn(process.execPath, [${JSON.stringify(file)}], { stdio: ${JSON.stringify(stdio)} }).unref();`);
  return "starter.cjs";
}
const command = (file: string, kind: "run" | "build" = "run") =>
  ({ id: `test:${file}`, label: file, kind, bin: process.execPath, args: [file] }) as DetectedCommand;

async function start(file: string, registers = [file.replace(".cjs", "")]): Promise<void> {
  expect(startRun(ctx, command(file))).not.toBeNull();
  await probe.waitForRegistered(registers, WITHIN.timeout);
}
const over = () => vi.waitFor(() => expect(runStatusOf(ctx).running).toBe(false), WITHIN);

describe("starting", () => {
  it("runs one at a time, and has its address while it runs", async () => {
    await start(writeApp("app"));
    await vi.waitFor(() => expect(runStatusOf(ctx).url).toMatch(/^http:\/\/localhost:\d+\/$/), WITHIN);
    expect(await (await fetch(runStatusOf(ctx).url!.replace("localhost", "127.0.0.1"))).text()).toBe("hello");
    expect(startRun(ctx, command("app.cjs"))).toBeNull();
  }, 60_000);

  it("says when the program isn't there, and how it ended by itself", async () => {
    startRun(ctx, { ...command("x"), bin: "n-dx-no-such-program" });
    await over();
    if (process.platform !== "win32") expect(runStatusOf(ctx).error).toContain("Could not run n-dx-no-such-program");
    writeFileSync(join(dir, "ends.cjs"), "console.error('no'); process.exitCode = 7;");
    startRun(ctx, command("ends.cjs"));
    await over();
    expect(runStatusOf(ctx)).toMatchObject({ exitCode: 7, error: "Exited with code 7", stopped: false, output: "no\n" });
  }, 60_000);
});

describe("a start that goes wrong before the command is reached", () => {
  /** The same slot, whatever folder the command is started in. */
  const shop = (): ServerContext => ({ ...ctx, workspace: "shop" });
  const saysWhyAndStartsAgain = async () => {
    writeApp("app");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "shop", scripts: { start: "node app.cjs" } }));
    expect(runStatusOf(shop())).toMatchObject({
      running: false, kind: "run", exitCode: null, stopped: false, error: expect.stringMatching(/^Could not start app\.cjs: ./),
    });
    expect(new Trying().get(shop(), Date.now()).tryIt).toEqual({ state: "failed", said: "It could not be started." });
    expect(startRun(shop(), command("app.cjs"))).toMatchObject({ running: true, error: null });
    await probe.waitForRegistered(["app"], WITHIN.timeout);
    expect(await stopRun(shop())).toBe(true);
  };

  // No program can be given a NUL, so Node throws before it starts one.
  it("gives the slot back with the reason when it throws", async () => {
    startRun(shop(), { ...command("app.cjs"), args: ["\0"] });
    await saysWhyAndStartsAgain();
  }, 60_000);

  it("gives it back also when that is told a moment later", async () => {
    startRun({ ...shop(), projectDir: join(dir, "gone") }, command("app.cjs"));
    await vi.waitFor(() => expect(runStatusOf(shop()).running).toBe(false), WITHIN);
    await saysWhyAndStartsAgain();
  }, 60_000);
});

describe("what a command is given", () => {
  /** Ends when its input does. An input that is closed has shown within the half second before the app below says its address. */
  const WATCHES_INPUT = "process.stdin.resume().on('end', () => process.exit(4));";

  it("is an open input for an app, since some tools end with it", async () => {
    writeFileSync(join(dir, "app.cjs"), `${WATCHES_INPUT}
      setTimeout(() => { console.log("http://localhost:4000"); ${standInReportScript("app")} }, 500);`);
    await start("app.cjs");
    await vi.waitFor(() => expect(runStatusOf(ctx).url).toBe("http://localhost:4000"), WITHIN);
    expect(runStatusOf(ctx).running).toBe(true);
    expect(await stopRun(ctx)).toBe(true);
  }, 60_000);

  it("is a closed input for a build", async () => {
    writeFileSync(join(dir, "build.cjs"), WATCHES_INPUT);
    startRun(ctx, command("build.cjs", "build"));
    await over();
    expect(runStatusOf(ctx).exitCode).toBe(4);
  }, 60_000);

  it("is the word that keeps Python from holding its output back", async () => {
    writeFileSync(join(dir, "env.cjs"), "console.log('unbuffered=' + process.env.PYTHONUNBUFFERED)");
    startRun(ctx, command("env.cjs"));
    await over();
    expect(runStatusOf(ctx).output).toBe("unbuffered=1\n");
  }, 60_000);
});

describe("what is said on the way", () => {
  it("may hold lines that aren't the keeper's", async () => {
    writeFileSync(join(dir, "prints.cjs"), "process.stdout.write('{ not a note\\nnull\\n7\\nloading')");
    vi.stubEnv("NODE_OPTIONS", `--require=${JSON.stringify(join(dir, "prints.cjs"))}`);
    await start(writeApp("app"));
    await vi.waitFor(() => expect(runStatusOf(ctx).url).toMatch(/^http:\/\/localhost:\d+\/$/), WITHIN);
    expect(await stopRun(ctx)).toBe(true);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
  }, 60_000);

  it("has an address that arrives in two pieces whole, with the other stream in between", async () => {
    writeFileSync(join(dir, "slow.cjs"), `
      process.stdout.write("Ready on http://localhost:47", () => process.stderr.write("warning\\n", () => {
        setTimeout(() => console.log("55/app"), 100);
      }));`);
    startRun(ctx, command("slow.cjs"));
    await over();
    expect(runStatusOf(ctx).url).toBe("http://localhost:4755/app");
  }, 60_000);

  it("is read no faster than it is taken, and arrives whole", async () => {
    const PIECE = 64 * 1024, PIECES = 512, note = join(dir, "waits");
    // Without somebody who waits it would write all of it. A piece that isn't taken for a second is written down.
    writeFileSync(join(dir, "loud.cjs"), `
      const piece = "x".repeat(${PIECE});
      const next = (left) => {
        if (left === 0) return;
        const waits = setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(note)}, String(left)), 1000);
        process.stdout.write(piece, () => { clearTimeout(waits); next(left - 1); });
      };
      next(${PIECES});`);
    const keeper = spawn(process.execPath, [join(WEB, "dist/server/run-keeper.js"), "run", process.execPath, "loud.cjs"], {
      cwd: dir, stdio: ["pipe", "pipe", "inherit"],
    });
    try {
      await vi.waitFor(() => expect(existsSync(note)).toBe(true), WITHIN);
      expect(Number(readFileSync(note, "utf8"))).toBeGreaterThan(PIECES / 2);
      let said = 0, ended: number | null | undefined;
      const read = noteReader((n) => {
        if ("said" in n) said += n.said.length;
        else if ("ended" in n) ended = n.ended;
      });
      keeper.stdout.setEncoding("utf8").on("data", read);
      await vi.waitFor(() => expect(ended).toBe(0), WITHIN);
      expect(said).toBe(PIECE * PIECES);
    } finally {
      // The end of its input ends it and the command.
      keeper.stdin.end();
      keeper.stdout.resume();
      if (keeper.exitCode === null) await new Promise((done) => keeper.once("exit", done));
    }
  }, 60_000);
});

// The command's parent is the keeper only where no cmd.exe stands between them.
describe.skipIf(process.platform === "win32")("when the keeper is killed", () => {
  const IGNORES = "process.on('SIGTERM', () => {}); process.on('SIGINT', () => {});";
  const SAYS_KEEPER = `require("node:fs").writeFileSync("keeper", String(process.ppid)); process.stdout.on("error", () => {});`;
  const killKeeper = () => process.kill(Number(readFileSync(join(dir, "keeper"), "utf8")), "SIGKILL");
  /** The keeper says the app's number before anything the app wrote. Killed before that, it leaves nothing that leads to the app. */
  const startKnown = async () => {
    await start(writeApp("app", SAYS_KEEPER + IGNORES));
    await vi.waitFor(() => expect(runStatusOf(ctx).url).not.toBeNull(), WITHIN);
  };

  it("ends an app that ignores the polite signal, and holds the slot until then", async () => {
    await startKnown();
    killKeeper();
    await vi.waitFor(() => {
      // Never over while the app is there.
      if (probe.isAlive("app")) expect(runStatusOf(ctx).running).toBe(true);
      expect(runStatusOf(ctx).running).toBe(false);
    }, WITHIN);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
  }, 60_000);

  it("answers a stop that was under way once the app is gone", async () => {
    await startKnown();
    const stopped = stopRun(ctx);
    killKeeper();
    expect(await stopped).toBe(true);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
    expect(runStatusOf(ctx)).toMatchObject({ running: false, stopped: true, error: null });
  }, 60_000);

  it("says that something is left, holds the slot, and tries again at the next stop", async () => {
    await startKnown();
    held.out = true;
    const stopped = stopRun(ctx);
    killKeeper();
    expect(await stopped).toBe(false);
    expect(runStatusOf(ctx).running).toBe(true);
    expect(startRun(ctx, command("app.cjs"))).toBeNull();
    expect(await stopRun(ctx)).toBe(false);
    held.out = false;
    expect(await stopRun(ctx)).toBe(true);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
  }, 60_000);
});

describe("stopping", () => {
  it("counts every stop, and leaves a build alone when only an app was meant", async () => {
    expect(await stopRun(ctx, "run")).toBe(true);
    expect(stopsAskedIn(ctx)).toBe(1);
    writeFileSync(join(dir, "build.cjs"), standInReportScript("build"));
    startRun(ctx, command("build.cjs", "build"));
    await probe.waitForRegistered(["build"], WITHIN.timeout);
    expect(await stopRun(ctx, "run")).toBe(true);
    expect(runStatusOf(ctx).running).toBe(true);
    expect(stopsAskedIn(ctx)).toBe(2);
    expect(await stopRun(ctx)).toBe(true);
    expect(runStatusOf(ctx).running).toBe(false);
  }, 60_000);

  it("answers once it is gone, and a second press joins the first", async () => {
    await start(writeApp("app"));
    const first = stopRun(ctx), second = stopRun(ctx);
    expect(second).toBe(first);
    expect(await first).toBe(true);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
    expect(runStatusOf(ctx)).toMatchObject({ running: false, stopped: true, error: null });
    expect(await stopRun(ctx)).toBe(true);
  }, 60_000);

  it("ends an app that ignores the polite signal", async () => {
    await start(writeApp("app", "process.on('SIGTERM', () => {}); process.on('SIGINT', () => {});"));
    expect(await stopRun(ctx)).toBe(true);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
  }, 60_000);

  // Windows has no process groups: what a command left there after it ended can't be found (run-keeper.ts).
  it.skipIf(process.platform === "win32").each(["inherit", "ignore"] as const)(
    "ends an app whose starter is gone, with its output on %s", async (stdio) => {
      writeApp("app");
      await start(writeStarter("app.cjs", stdio), ["app"]);
      expect(runStatusOf(ctx).running).toBe(true);
      expect(await stopRun(ctx)).toBe(true);
      await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
    }, 60_000,
  );

  it("starts again right after, once the old one is gone", async () => {
    await start(writeApp("app"));
    void stopRun(ctx);
    expect(startRun(ctx, command("app.cjs"))).toBeNull();
    expect(await runStoppingIn(ctx)).toBe(true);
    await start(writeApp("next"));
    await vi.waitFor(() => expect(probe.alive()).toEqual(["next"]), WITHIN);
  }, 60_000);

  it("ends what runs in a workspace that is no longer served", async () => {
    await start(writeApp("app"));
    dropRun(ctx);
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
    await vi.waitFor(() => expect(runStatusOf(ctx).commandId).toBeNull(), WITHIN);
  }, 60_000);
});

describe("when n-dx's server ends", () => {
  let server: ChildProcess | undefined;
  afterEach(() => { server?.kill("SIGKILL"); });

  it.each(["SIGTERM", "SIGKILL"] as const)("nothing the app started is left, on %s", async (signal) => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "shop", scripts: { start: `node ${writeApp("app")}` } }));
    const proc = server = spawn(process.execPath, [join(WEB, "dist/cli/index.js"), "serve", "--port=0", dir], {
      // Never the project as cwd: Windows locks a process's cwd outright.
      cwd: WEB, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NDX_HOME: join(dir, "home") },
    });
    let said = "";
    for (const stream of [proc.stdout, proc.stderr]) stream.on("data", (d: Buffer) => { said += d.toString(); });
    const base = await vi.waitFor(() => {
      const found = /http:\/\/(?:localhost|127\.0\.0\.1):([1-9]\d*)/.exec(said);
      if (!found) throw new Error(`The server said no address:\n${said}`);
      return `http://127.0.0.1:${found[1]}`;
    }, WITHIN);
    const res = await fetch(`${base}/api/run-commands/start`, { method: "POST", body: JSON.stringify({ id: "npm:start" }) });
    expect(res.status, await res.text()).toBe(202);
    await probe.waitForRegistered(["app"], WITHIN.timeout);

    const exited = new Promise((done) => proc.once("exit", done));
    proc.kill(signal);
    await exited;
    await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
  }, 90_000);
});

describe("from the pages", () => {
  it("starts, shows its address, and stops also when the plan is broken", async () => {
    cpSync(FIXTURE, ctx.rexDir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "shop", scripts: { start: `node ${writeApp("app")}` } }));
    await refreshPRDCache(ctx.rexDir);
    const { baseUrl, close } = await startRouteTestServer(async (req, res) =>
      await handleAppStateRoute(req, res, ctx) || await handleAppActRoute(req, res, ctx));
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const state = async () => {
        const { nodes, can, version } = await (await fetch(`${baseUrl}/api/app/state`)).json() as AppState;
        return { tryIt: nodes.find((n) => n.kind === "project")!["tryIt"] as TryIt, can, version };
      };
      const press = async (name: string, args: object) =>
        (await (await fetch(`${baseUrl}/api/app/act/${name}`, { method: "POST", body: JSON.stringify(args) })).json()) as ActReply;

      const before = await state();
      expect(before.tryIt).toEqual({ state: "stopped" });
      expect(before.can).toContain("try-it");
      expect(before.can).not.toContain("stop-trying");

      expect(await press("try-it", { id: CHANGE, bin: "calc" })).toMatchObject({ ok: false });
      expect(await Promise.all([press("try-it", { id: CHANGE }), press("try-it", { id: CHANGE })])).toEqual([{ ok: true }, { ok: true }]);
      await vi.waitFor(async () => {
        const { tryIt, can, version } = await state();
        expect(tryIt).toEqual({ state: "running", url: expect.stringMatching(/^http:\/\/localhost:\d+\/$/) });
        expect(can).toContain("stop-trying");
        expect(can).not.toContain("try-it");
        expect(version).not.toBe(before.version);
      }, WITHIN);

      rmSync(ctx.rexDir, { recursive: true });
      expect(await press("try-it", { id: CHANGE })).toMatchObject({ ok: false });
      expect(await press("stop-trying", {})).toEqual({ ok: true });
      await vi.waitFor(() => expect(probe.alive()).toEqual([]), WITHIN);
      expect((await state()).tryIt).toEqual({ state: "stopped" });
    } finally {
      quiet.mockRestore();
      await close();
    }
  }, 60_000);
});
