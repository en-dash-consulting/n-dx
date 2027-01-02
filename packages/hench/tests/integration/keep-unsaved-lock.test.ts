// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * The lock a `--keep-unsaved` run holds from before its copy is made until
 * after the copy's end, so `hench unsaved` never takes the copy away from under
 * it; and the refusal in a folder without git, where no copy can be made.
 */

const DIST = join(import.meta.dirname, "../../dist");
const posix = process.platform !== "win32";

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => { await p.dispose(); });

const locks = (): string[] => {
  const at = join(p.henchDir, "locks");
  return existsSync(at) ? readdirSync(at).filter((name) => name.endsWith(".lock")) : [];
};

/** The error of `hench unsaved <sub> --yes`, or undefined when it did it. */
async function unsavedError(sub: string, dir = p.projectDir): Promise<string | undefined> {
  const { cmdUnsaved } = await import("../../src/cli/commands/unsaved.js");
  return cmdUnsaved([sub, dir], { yes: "true" }).then(() => undefined, (err: Error) => err.message);
}

/** The next commit's hook says it is `waiting`, then waits for `go`. */
async function holdTheStart(): Promise<{ go: () => void; waiting: () => boolean }> {
  const { resolveStore } = await import("@n-dx/rex");
  await (await resolveStore(p.rexDir)).updateItem("task-1", { status: "deferred" });
  p.git("add", "-A");
  p.git("commit", "-qm", "deferred");
  // Hooks run confined where the computer can do that, and may not write into .hench then.
  p.hook("pre-commit", ": > .git/waiting", "n=0", "while [ ! -e .git/go ] && [ $n -lt 300 ]; do sleep 0.1; n=$((n+1)); done");
  return {
    go: () => writeFileSync(join(p.projectDir, ".git", "go"), ""),
    waiting: () => existsSync(join(p.projectDir, ".git", "waiting")),
  };
}

const RUNNING = /A build is running in this folder/;

describe("while a build over unsaved files is under way, its copy cannot be put back or deleted", () => {
  it("as it starts", async () => {
    const hold = await holdTheStart();
    p.leaveUnsavedFiles();
    p.cli.script(p.agent());

    const running = p.cmd({ "reset-deferred": "true" });
    let seen: unknown[] = [];
    try {
      await vi.waitFor(() => expect(hold.waiting()).toBe(true), { timeout: 20_000 });
      seen = [await unsavedError("done"), await unsavedError("put-back"), p.copies().length];
    } finally {
      hold.go();
    }
    const { error, runs } = await running;

    expect(seen).toEqual([expect.stringMatching(RUNNING), expect.stringMatching(RUNNING), 1]);
    expect(error).toBeUndefined();
    expect(runs.map((run) => run.status)).toEqual(["completed"]);
    expect([p.copies(), locks()]).toEqual([[], []]);
  });

  it("from before it is made until after it is gone", async () => {
    const { ProcessLimiter } = await import("../../src/process/limiter.js");
    const { acquire, release } = ProcessLimiter.prototype;
    const copies: string[][] = [];
    vi.spyOn(ProcessLimiter.prototype, "acquire").mockImplementation(async function (this: InstanceType<typeof ProcessLimiter>, id) {
      copies.push(p.copies());
      await acquire.call(this, id);
    });
    vi.spyOn(ProcessLimiter.prototype, "release").mockImplementation(async function (this: InstanceType<typeof ProcessLimiter>) {
      if (this.acquired) copies.push(p.copies());
      await release.call(this);
    });
    p.leaveUnsavedFiles();
    p.cli.script(p.agent());

    const { runs } = await p.cmd();

    expect(runs[0]!.unsavedCopy?.files).toHaveLength(3);
    expect(copies).toEqual([[], []]);
  });

  it("when it starts right after done asked whether one runs", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => p.put("other.txt", "the build's version\n")));
    const [run] = (await p.cmd()).runs;
    const copy = join(p.copiesDir(), run!.id);
    const aside = join(p.henchDir, "runs", "copy");
    renameSync(copy, aside);
    vi.resetModules();
    const liveness = await vi.importActual<typeof import("../../src/process/run-liveness.js")>("../../src/process/run-liveness.js");
    // No build ran at that moment, and the next one has its copy already.
    vi.doMock("../../src/process/run-liveness.js", () => ({
      ...liveness,
      collectLiveLocks: () => { renameSync(aside, copy); return []; },
    }));
    try {
      expect(await unsavedError("done")).toMatch(/There is no copy/);
      expect(p.copies()).toEqual([run!.id]);
    } finally {
      vi.doUnmock("../../src/process/run-liveness.js");
    }
  });
});

describe("a build of another project in the same repository", () => {
  it("keeps its copy too, whichever project asks", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => p.put("other.txt", "the build's version\n")));
    await p.cmd();
    const beside = join(p.projectDir, "beside");
    mkdirSync(beside);
    const { ProcessLimiter } = await import("../../src/process/limiter.js");
    const build = new ProcessLimiter(p.henchDir, 3);
    await build.acquire();
    try {
      const isNamed = expect.stringMatching(
        new RegExp(`^A build is running in another project of this repository, .*${basename(p.projectDir)}\\. Wait until it has ended`),
      );
      expect([await unsavedError("done", beside), await unsavedError("put-back", beside)]).toEqual([isNamed, isNamed]);
      expect([p.copies().length, p.read("other.txt")]).toEqual([1, "the build's version\n"]);
    } finally {
      await build.release();
    }
    expect(await unsavedError("done", beside)).toBeUndefined();
    expect(p.copies()).toEqual([]);
  });
});

describe("a lock that is only being written", () => {
  it("is not there yet for another build that starts, which would delete it as broken", async () => {
    const { ProcessLimiter } = await import("../../src/process/limiter.js");
    const at = join(p.henchDir, "locks"), seen: string[] = [];
    mkdirSync(at, { recursive: true });
    const looking = (async () => {
      while (seen.length === 0) {
        for (const name of locks()) seen.push(readFileSync(join(at, name), "utf-8"));
        await new Promise((resolve) => setImmediate(resolve));
      }
    })();
    const build = new ProcessLimiter(p.henchDir, 3);
    await build.acquire();
    await looking;
    expect(JSON.parse(seen[0]!)).toMatchObject({ pid: process.pid });
    expect(readdirSync(at)).toEqual([`${process.pid}.lock`]);
    await build.release();
    expect(readdirSync(at)).toEqual([]);
  });
});

describe("the lock is given back", () => {
  it("when the start is refused, the copy made or not", async () => {
    p.leaveUnsavedFiles();
    p.git("init", "-q", "lib");
    expect((await p.cmd()).error?.message).toMatch(/git repositories of their own/);
    expect(locks()).toEqual([]);

    rmSync(join(p.projectDir, "lib"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    const { error } = await p.cmd({ epic: "no-such-epic" });
    expect(error).toBeDefined();
    expect([locks(), p.copies()]).toEqual([[], []]);
  });

  it("when a step is being set aside, which is asked before anything is copied", async () => {
    const { aloneInFolder } = await import("../../src/process/save-points.js");
    p.leaveUnsavedFiles();
    // Making the copy would refuse this one.
    p.git("init", "-q", "lib");

    const { error, runs } = await aloneInFolder(p.projectDir, () => p.cmd());

    expect(error?.message).toMatch(/^n-dx is already working/);
    expect([runs, locks(), p.copies()]).toEqual([[], [], []]);
  });

  it("when the build fails, and its copy can be put back then", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => p.put("other.txt", "the build's version\n")));

    const { runs } = await p.cmd();

    expect(runs.map((run) => run.status)).toEqual(["failed"]);
    expect(locks()).toEqual([]);
    expect(await unsavedError("put-back")).toBeUndefined();
    expect(p.read("other.txt")).toBe("the person's edit\n");
  });

  /** Run a program with node until it ends; `at` is called on each output. */
  const node = (args: string[], at: (out: string, kill: (signal: NodeJS.Signals) => void) => void = () => {}) =>
    new Promise<{ code: number | null; signal: string | null }>((done, fail) => {
      const child = spawn(process.execPath, args, {
        cwd: p.projectDir, env: hermeticEnv({ CLAUDE_CLI_PATH: process.execPath }), stdio: ["ignore", "pipe", "inherit"],
      });
      let out = "";
      child.stdout.on("data", (chunk) => { out += chunk; at(out, (signal) => child.kill(signal)); });
      child.on("error", fail);
      child.on("close", (code, signal) => done({ code, signal }));
    });

  const holding = (then: string): string[] => ["--input-type=module", "-e", [
    `import { ProcessLimiter } from ${JSON.stringify(pathToFileURL(join(DIST, "process/limiter.js")).href)};`,
    `await new ProcessLimiter(${JSON.stringify(p.henchDir)}, 3).acquire();`,
    then,
  ].join("\n")];

  it("when the process exits by itself", async () => {
    expect(await node(holding("process.exit(3);"))).toMatchObject({ code: 3 });
    expect(locks()).toEqual([]);
  });

  it.skipIf(!posix).each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("when %s ends it", async (name) => {
    const wait = "setTimeout(() => {}, 20_000); console.log('ready');";
    const ended = await node(holding(wait), (_out, kill) => kill(name));
    expect([ended.signal, locks()]).toEqual([name, []]);
  });

  it.skipIf(!posix)("not before the run has ended, when the run stops for a signal itself", async () => {
    const lock = `(await import("node:fs")).readdirSync(${JSON.stringify(join(p.henchDir, "locks"))}).length`;
    const interrupt = JSON.stringify(pathToFileURL(join(DIST, "process/run-interrupt.js")).href);
    const stop = `const alive = setTimeout(() => {}, 20_000);
      (await import(${interrupt})).installRunInterrupt({
        onStop: () => setTimeout(async () => { clearTimeout(alive); process.exit(40 + ${lock}); }, 50),
      });
      console.log("ready");`;
    expect(await node(holding(stop), (_out, kill) => kill("SIGINT"))).toMatchObject({ code: 41 });
    expect(locks()).toEqual([]);
  });

  it.skipIf(!posix)("when Ctrl-C ends a build that is still starting, and its copy goes, since every file is as it was", async () => {
    const hold = await holdTheStart();
    p.leaveUnsavedFiles();
    let stop: ((signal: NodeJS.Signals) => void) | undefined;
    // Once: whoever pressed it once does not expect to have to press it again.
    const poll = setInterval(() => {
      if (!stop || !hold.waiting()) return;
      clearInterval(poll);
      stop("SIGINT");
    }, 50);
    try {
      const ended = await node(
        [join(DIST, "cli/index.js"), "run", "--task=task-1", "--auto", "--yes", "--keep-unsaved", "--reset-deferred", p.projectDir],
        (_out, kill) => { stop = kill; },
      );
      expect(ended.signal).toBe("SIGINT");
    } finally {
      clearInterval(poll);
      hold.go();
    }
    expect([locks(), p.copies()]).toEqual([[], []]);
    expect(p.read("other.txt")).toBe("the person's edit\n");
  });
});

describe("in a folder without git", () => {
  it("the run and --resolve refuse, and nothing changes", async () => {
    p.leaveUnsavedFiles();
    rmSync(join(p.projectDir, ".git"), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    p.cli.script((...args) => { p.put("notes.txt", "the build's\n"); p.remove("keep.txt"); return p.idle(...args); });
    const files = (): Record<string, string> => Object.fromEntries(
      readdirSync(p.projectDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .map((path) => [path, readFileSync(path, "hex")]),
    );
    const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");
    const { refusals } = await resolveRun(p.projectDir, { task: "task-1", auto: "true", "keep-unsaved": "true" });
    const before = files();

    const { error, runs } = await p.cmd();

    expect(error?.message).toMatch(/did not start, because this folder is not in a git repository[^]*Nothing was changed\./);
    expect(refusals.find((refusal) => refusal.code === "unsaved-no-git")?.message).toBe(error!.message);
    expect([runs, p.cli.invocations, locks()]).toEqual([[], [], []]);
    const claude = join(p.henchDir, "runs", "claude"); // The stand-in `cmd` writes.
    expect({ ...files(), [claude]: undefined }).toEqual({ ...before, [claude]: undefined });
  });
});
