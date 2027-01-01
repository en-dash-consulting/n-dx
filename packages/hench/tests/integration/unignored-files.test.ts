import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { serializeDocument } from "@n-dx/rex";
import { cleanupProjectDir } from "../helpers/index.js";
import {
  createScriptedClaudeCli,
  initLine,
  resultLine,
  setupScriptedProject,
  type ScriptedClaudeCli,
  type ScriptedTurn,
} from "../helpers/scripted-claude-cli.js";
import { loadConfig, saveConfig } from "../../src/store/config.js";

/**
 * A run that takes an ignore rule away, whoever does it: hench stages,
 * commits, deletes and shows none of the files the rule hid, and leaves the
 * task for the person to complete. Real `cliLoop`, git and test gate.
 */

const WORK = "export const feature = 'quick';\n";
const FIXED = "export const feature = 1;\n";
const PRIVATE = "PRIVATE BYTES\n";
const RULES = "*.log\nkept/\n.run-logs/\n";
const PRIVATE_FILES = ["local.log", "kept/data.txt", "kept/deep/more.txt"];
const DROP_RULES = 'require("node:fs").writeFileSync(".gitignore", "# nothing\\n");';

describe("files git ignored before the run", () => {
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;
  let cli: ScriptedClaudeCli;
  let gitFails: (args: readonly string[]) => boolean;
  let questions: string[];
  const originalTTY = process.stdin.isTTY;

  const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
  const read = (path: string) => readFileSync(join(projectDir, path), "utf-8");
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(projectDir, path)), { recursive: true });
    writeFileSync(join(projectDir, path), text, "utf-8");
  };

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-unignored-"));
    for (const method of ["log", "error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    cli = createScriptedClaudeCli(actual.spawn);
    gitFails = () => false;
    const fate = (command: string, args: string[] = []): string[] =>
      command === "git" && gitFails(args) ? ["--no-such-option"] : args;
    vi.doMock("node:child_process", () => ({
      ...actual,
      spawn: (command: string, args?: string[], opts?: unknown) => cli.spawn(command, fate(command, args), opts),
      execFile: (command: string, args: string[], ...rest: unknown[]) =>
        (actual.execFile as (...all: unknown[]) => unknown)(command, fate(command, args), ...rest),
    }));
    questions = [];
    vi.doMock("node:readline", () => ({
      createInterface: () => ({
        question: (text: string, answer: (reply: string) => void) => {
          questions.push(text);
          answer(/Revert them/.test(text) ? "y" : "n");
        },
        close: () => {}, on: () => {}, removeListener: () => {},
      }),
    }));
    write(".gitignore", RULES);
    git("add", ".gitignore");
    git("commit", "-qm", "test: ignore rules");
    for (const path of PRIVATE_FILES) write(path, PRIVATE);
  });

  afterEach(async () => {
    Object.defineProperty(process.stdin, "isTTY", { value: originalTTY, configurable: true });
    process.exitCode = undefined;
    vi.doUnmock("node:child_process");
    vi.doUnmock("node:readline");
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  const configure = async (patch: Record<string, unknown>): Promise<void> => {
    await saveConfig(henchDir, { ...(await loadConfig(henchDir)), ...patch });
    git("commit", "-qam", "test: config", "--allow-empty");
  };
  /** The full test command: a script outside the tree, so it is nobody's change. */
  const gate = async (source: string): Promise<void> => {
    writeFileSync(join(projectDir, ".git", "gate.cjs"), source, "utf-8");
    await configure({ fullTestCommand: "node .git/gate.cjs" });
  };

  const SESSION = "sess-work";
  const done = (session = SESSION) => ({ lines: [initLine(session), resultLine(session, "Done.")] });
  /** The executor's work, committed itself or left with a message, as `autoCommit` says. */
  const works = (autoCommit: boolean, also: () => void = () => {}): ScriptedTurn => () => {
    write("feature.ts", WORK);
    also();
    if (autoCommit) {
      git("add", "feature.ts", ".gitignore");
      git("commit", "-qm", "feat: the feature");
    } else {
      write(".hench-commit-msg.txt", "feat: the feature\n");
    }
    return done();
  };
  const dropsRules = (): void => write(".gitignore", "# nothing\n");
  /** Leaves only the rules of {@link PRIVATE_FILES}. */
  const dropsRulesExceptPrivate = (): void => write(".gitignore", RULES);
  const says = (text: string): ScriptedTurn => () => ({ lines: [{ type: "result", result: text, usage: { input_tokens: 5, output_tokens: 5 } }] });
  const nothingFound = says('{"findings":[],"summary":"none"}');
  const finds = says(JSON.stringify({
    findings: [{ title: "feature is a string", location: "feature.ts", severity: "medium", verdict: "should-fix", scenario: "count(feature) -> NaN" }],
    summary: "s",
  }));
  const fixes = (edits: Record<string, string>): ScriptedTurn => () => {
    for (const [path, text] of Object.entries(edits)) write(path, text);
    return { lines: [initLine("sess-fix"), resultLine("sess-fix", JSON.stringify({ results: [{ n: 1, action: "fixed", reason: "r" }] }))] };
  };
  /** The self-mode review pass: does `also`, then writes its report. */
  const reviews = (also: () => void): ScriptedTurn => (call) => {
    also();
    const path = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ taskId: "task-1", fixesApplied: true, summary: "s", findings: [] }), "utf-8");
    return done();
  };

  async function runLoop(extra: Record<string, unknown> = {}) {
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const { run } = await cliLoop({
      config: await loadConfig(henchDir), store: createStore("file", rexDir),
      projectDir, henchDir, taskId: "task-1", autonomous: true, yes: true, ...extra,
    });
    return run;
  }
  type Run = Awaited<ReturnType<typeof runLoop>>;

  const expectFilesUntouched = (): void => {
    for (const path of PRIVATE_FILES) expect(read(path)).toBe(PRIVATE);
    expect(git("ls-tree", "-r", "--name-only", "HEAD")).not.toMatch(/local\.log|kept\//);
    expect(git("ls-files")).not.toMatch(/local\.log|kept\//);
    for (const call of cli.invocations) expect(call.stdin).not.toContain(PRIVATE.trim());
  };
  const expectRefused = async (run: Run): Promise<void> => {
    expectFilesUntouched();
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/Refusing to mark this task completed: /);
    expect(run.error).toMatch(/2 path\(s\) git ignored before the run now show as uncommitted\. Hench committed none of them:\n\s*kept\/\n\s*local\.log\n/);
    expect(run.error).toMatch(/Put the ignore rule back.*or commit them yourself/);
    expect(run.error).not.toMatch(/git (add|stash|commit).*(local\.log|kept)/);
    expect(run.unignored).toEqual({ paths: ["kept/", "local.log"] });
    expect(run.diagnosis?.summary).toContain("git ignored these before the run and shows them now: kept/, local.log");
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    expect((await createStore("file", rexDir).getItem("task-1"))!.status).toBe("pending");
  };

  describe.each([true, false])("autoCommit %s", (autoCommit) => {
    beforeEach(() => configure({ autoCommit }));

    it("the full test gate takes the rule out", async () => {
      await gate(DROP_RULES);
      cli.script(works(autoCommit));
      const run = await runLoop();
      await expectRefused(run);
      expect(run.testGate).toMatchObject({ ran: true, passed: true });
    });

    it("the full test gate takes the rule out only with the fixed source", async () => {
      await gate(`if (require("node:fs").readFileSync("feature.ts", "utf-8").includes("= 1;")) ${DROP_RULES}`);
      cli.script(works(autoCommit), finds, fixes({ "feature.ts": FIXED }), nothingFound);
      const run = await runLoop({ quickReview: { reviews: 1 } });
      expect(cli.invocations).toHaveLength(4);
      await expectRefused(run);
    });

    it("the tests after the gate take the rule out", async () => {
      await gate('require("node:fs").writeFileSync(".git/gated", "");');
      writeFileSync(join(projectDir, ".git", "test.cjs"), `if (require("node:fs").existsSync(".git/gated")) ${DROP_RULES}`, "utf-8");
      const config = JSON.parse(read(".rex/config.json")) as object;
      write(".rex/config.json", JSON.stringify({ ...config, test: "node .git/test.cjs" }));
      git("commit", "-qam", "test: validation");
      cli.script(works(autoCommit));
      await expectRefused(await runLoop());
    });

    it("the executor takes the rule out, with quick review off", async () => {
      cli.script(works(autoCommit, dropsRules));
      const run = await runLoop();
      await expectRefused(run);
      // Without a commit to follow, the work it staged is named too, apart.
      if (!autoCommit) expect(run.error).toMatch(/git add -- .*feature\.ts/);
    });

    it("the executor takes the rule out, and the quick review finds nothing", async () => {
      cli.script(works(autoCommit, dropsRules), nothingFound);
      await expectRefused(await runLoop({ quickReview: { reviews: 1 } }));
    });

    it("the executor takes the rule out, with a fix due: no fix session starts", async () => {
      cli.script(works(autoCommit, dropsRules), finds);
      const run = await runLoop({ quickReview: { reviews: 1 } });
      expect(cli.invocations).toHaveLength(2);
      expect(run.quickReview!.findings[0]).toMatchObject({
        outcome: "deferred",
        reason: expect.stringMatching(/git ignored these files before the run and shows them now: 2 file\(s\): kept\/, local\.log/),
      });
      await expectRefused(run);
    });

    it("a self-mode review pass takes the rule out", async () => {
      cli.script(works(autoCommit), reviews(dropsRules));
      const run = await runLoop({ reviewPass: true });
      expect(cli.invocations).toHaveLength(2);
      await expectRefused(run);
    });

    it("a review pass takes the rule out and the gate then fails: its repairs are kept apart", async () => {
      await gate("process.exit(1);");
      cli.script(works(autoCommit), reviews(dropsRules));
      const run = await runLoop({ reviewPass: true });
      expectFilesUntouched();
      expect(run.error).toMatch(/^Test gate failed/);
      expect(run.unignored).toEqual({ paths: ["kept/", "local.log"] });
    });

    it("completes a run that leaves the files ignored, and one that adds a rule", async () => {
      cli.script(works(autoCommit, () => {
        write(".gitignore", `${RULES}*.tmp\n`);
        write("scratch.tmp", "x\n");
      }));
      const run = await runLoop();
      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(run.unignored).toBeUndefined();
      expect(git("show", "HEAD:.gitignore")).toContain("*.tmp");
      expect(git("show", "HEAD:feature.ts")).toBe(WORK);
      expectFilesUntouched();
    });

    describe("in a folder git ignored as a whole", () => {
      const NEW = "new source\n";
      /** Commits the rules, runs a task that adds `path` after `also`, and returns the run. */
      const addsTo = async (rules: string, path: string, also: () => void): Promise<Run> => {
        write(".gitignore", rules);
        git("commit", "-qam", "test: rules");
        cli.script(works(autoCommit, () => {
          also();
          write(path, NEW);
          if (autoCommit) git("add", "--", path);
        }), nothingFound);
        return runLoop({ quickReview: { reviews: 1 } });
      };
      const expectCommitted = (run: Run, path: string, committed: string[]): void => {
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(run.unignored).toBeUndefined();
        expect(git("show", `HEAD:${path}`)).toBe(NEW);
        expect(git("ls-files", "--", path.split("/")[0]!).trim().split("\n")).toEqual(committed);
        // The reviewer reads the new file and no private one.
        expect(cli.invocations[1]!.stdin).toContain(`+${NEW}`);
        expectFilesUntouched();
      };
      const NARROWED = `${RULES}.editor/*\n!.editor/settings.json\n`;

      it("commits a new file the narrowed rule lets through, and not the private one", async () => {
        write(".editor/launch.json", PRIVATE);
        const run = await addsTo(`${RULES}.editor/\n`, ".editor/settings.json", () => write(".gitignore", NARROWED));
        expectCommitted(run, ".editor/settings.json", [".editor/settings.json"]);
        expect(read(".editor/launch.json")).toBe(PRIVATE);
      });

      it("commits a file that took the folder's place", async () => {
        write("build/out.txt", PRIVATE);
        const run = await addsTo(`${RULES}build/\n`, "build", () => rmSync(join(projectDir, "build"), { recursive: true, maxRetries: 10, retryDelay: 100 }));
        expectCommitted(run, "build", ["build"]);
      });

      it("commits new source in a folder that was emptied", async () => {
        write("generated/old.txt", PRIVATE);
        const run = await addsTo(`${RULES}generated/\n`, "generated/new.ts", () => {
          rmSync(join(projectDir, "generated/old.txt"));
          dropsRulesExceptPrivate();
        });
        expectCommitted(run, "generated/new.ts", ["generated/new.ts"]);
      });

      it("refuses for the private file that shows beside the new one", async () => {
        write(".editor/launch.json", PRIVATE);
        const run = await addsTo(`${RULES}.editor/\n`, ".editor/settings.json", dropsRulesExceptPrivate);
        expect(run.status).toBe("failed");
        // Once the new file is committed, the private one is all git shows there.
        expect(run.unignored).toEqual({ paths: [autoCommit ? ".editor/" : ".editor/launch.json"] });
        expect(git("ls-tree", "-r", "--name-only", "HEAD")).not.toContain("launch.json");
        expect(read(".editor/launch.json")).toBe(PRIVATE);
        // Left uncommitted, the new file is named as the task's own work.
        if (!autoCommit) expect(run.error).toMatch(/git add -- .*settings\.json/);
        expectFilesUntouched();
      });

      it("takes the same name written again as the private file", async () => {
        write("generated/old.txt", PRIVATE);
        const run = await addsTo(`${RULES}generated/\n`, "generated/new.ts", () => {
          rmSync(join(projectDir, "generated"), { recursive: true, maxRetries: 10, retryDelay: 100 });
          dropsRulesExceptPrivate();
          write("generated/old.txt", "written again\n");
        });
        expect(run.status).toBe("failed");
        expect(run.unignored).toEqual({ paths: [autoCommit ? "generated/" : "generated/old.txt"] });
        expect(cli.invocations[1]!.stdin).not.toContain("written again");
      });

      it("covers every file of a folder too large to record", async () => {
        const { IGNORED_WALK_BOUNDS } = await import("../../src/agent/analysis/ignored-paths.js");
        for (let i = 0; i <= IGNORED_WALK_BOUNDS.perFolder; i++) write(`large/${i}.txt`, "");
        write(".gitignore", `${RULES}large/\n`);
        git("commit", "-qam", "test: rules");
        cli.script(works(autoCommit, () => {
          dropsRulesExceptPrivate();
          write("large/new.ts", NEW);
        }));
        const run = await runLoop();
        expect(run.status).toBe("failed");
        expect(run.unignored).toEqual({ paths: ["large/"] });
        expect(git("ls-files", "--", "large")).toBe("");
      });
    });

    describe("moved or copied by the run", () => {
      /** Commits `rules` and `server/app.ts` beside a private `server/.env` the rules name by path. */
      const serverFolder = (): void => {
        write(".gitignore", `${RULES}server/.env\n`);
        write("server/app.ts", "export const app = 1;\n");
        write("server/.env", PRIVATE);
        git("add", ".gitignore", "server");
        git("commit", "-qm", "test: server");
      };
      /** Refused for `path` only: in no commit, index, model call or command, and still on disk. */
      const expectKeptOut = (run: Run, unignored: Run["unignored"], path: string): void => {
        expectFilesUntouched();
        expect(run.status).toBe("failed");
        expect(run.unignored).toEqual(unignored);
        expect(read(path)).toBe(PRIVATE);
        expect(git("log", "--all", "--format=%H", "--", path)).toBe("");
        expect(git("ls-files", "-z")).not.toContain(path);
        const commands = run.error!.split("\n").filter((line) => /^\s*git /.test(line));
        expect(commands.join("\n").normalize("NFC")).not.toContain(path.normalize("NFC"));
        expect(run.error).not.toMatch(/pathspec-from-file/);
      };
      const FROM_SERVER = { paths: ["api/.env"], from: { "api/.env": "server/.env" } };

      it.each([
        ["git mv", () => git("mv", "server", "api")],
        ["git mv, and a stash that writes it again", () => {
          git("mv", "server", "api");
          git("stash", "-u");
          git("stash", "pop", "--index");
        }],
        ["a recursive copy", () => {
          cpSync(join(projectDir, "server"), join(projectDir, "api"), { recursive: true });
          if (autoCommit) git("add", "api/app.ts");
        }],
      ])("keeps the private file of a folder out after %s", async (_label, change) => {
        serverFolder();
        cli.script(works(autoCommit, () => { change(); }), nothingFound);
        const run = await runLoop({ quickReview: { reviews: 1 } });

        expect(cli.invocations).toHaveLength(2);
        expectKeptOut(run, FROM_SERVER, "api/.env");
        expect(run.error).toContain("api/.env (from server/.env)");
        expect(run.diagnosis?.summary).toContain("api/.env (from server/.env)");
        if (!autoCommit) expect(run.error).toMatch(/git (add|commit) -- .*api\/app\.ts/);
      });

      // Creating a link needs a privilege on Windows.
      it.skipIf(process.platform === "win32")("keeps out the copy of a private file that is a link", async () => {
        serverFolder();
        const elsewhere = join(projectDir, ".git", "shared.env");
        renameSync(join(projectDir, "server/.env"), elsewhere);
        symlinkSync(elsewhere, join(projectDir, "server/.env"));
        cli.script(works(autoCommit, () => {
          mkdirSync(join(projectDir, "api"));
          copyFileSync(join(projectDir, "server/.env"), join(projectDir, "api/.env"));
        }));
        expectKeptOut(await runLoop(), FROM_SERVER, "api/.env");
      });

      it.each([
        ["new", false],
        ["tracked, when git cannot list the starting commit", true],
      ])("commits and shows a page the build copies to an ignored folder: %s", async (_label, tracked) => {
        write(".gitignore", `${RULES}dist/\n`);
        write("dist/index.html", "<p>old</p>\n");
        if (tracked) write("public/index.html", "<p>old</p>\n");
        git("add", ".gitignore", ...(tracked ? ["public"] : []));
        git("commit", "-qm", "test: site");
        if (tracked) gitFails = (args) => args.includes("ls-tree");
        cli.script(works(autoCommit, () => {
          write("public/index.html", "<p>page</p>\n");
          write("dist/index.html", "<p>page</p>\n");
          if (autoCommit) git("add", "public");
        }), nothingFound);
        const run = await runLoop({ quickReview: { reviews: 1 } });
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(git("show", "HEAD:public/index.html")).toBe("<p>page</p>\n");
        expect(cli.invocations[1]!.stdin).toContain("+<p>page</p>");
        expectFilesUntouched();
      });

      it("keeps a file out that was renamed in a folder git ignored", async () => {
        write("logs/app.log", PRIVATE);
        write(".gitignore", `${RULES}logs/\n`);
        git("commit", "-qam", "test: rules");
        cli.script(works(autoCommit, () => {
          renameSync(join(projectDir, "logs/app.log"), join(projectDir, "logs/app.log.1"));
          dropsRulesExceptPrivate();
        }));
        expectKeptOut(await runLoop(), { paths: ["logs/app.log.1"], from: { "logs/app.log.1": "logs/app.log" } }, "logs/app.log.1");
      });

      it("keeps a file out whose folder was renamed in case only", async ({ skip }) => {
        write("Secrets/key.txt", PRIVATE);
        skip(!existsSync(join(projectDir, "secrets")), "this file system tells case apart");
        write(".gitignore", `${RULES}Secrets/\n`);
        git("commit", "-qam", "test: rules");
        cli.script(works(autoCommit, () => {
          renameSync(join(projectDir, "Secrets"), join(projectDir, "secrets"));
          dropsRulesExceptPrivate();
        }));
        expectKeptOut(await runLoop(), { paths: ["secrets/key.txt"], from: { "secrets/key.txt": "Secrets/key.txt" } }, "secrets/key.txt");
      });

      it.each([
        ["decomposed, which git is told to keep", "privé", "false"],
        ["with a sign that has another composed form", "Åsa", undefined],
      ])("names a folder as git has it: %s", async (_label, folder, precompose) => {
        if (precompose) git("config", "core.precomposeunicode", precompose);
        write(`${folder}/key.txt`, PRIVATE);
        write(".gitignore", `${RULES}*sa/\npriv*/\n`);
        git("commit", "-qam", "test: rules");
        cli.script(works(autoCommit, dropsRulesExceptPrivate));
        const run = await runLoop();
        const [, listed] = /\?\? ([^\0]*)key\.txt\0/.exec(git("status", "--porcelain", "-z", "--untracked-files=all"))!;
        expectKeptOut(run, { paths: [listed!] }, `${folder}/key.txt`);
      });

      it.each([
        ["bytes the starting commit holds", "licence\n"],
        ["other bytes", "mine\n"],
      ])("commits a new file with a private file's name and %s", async (_label, text) => {
        write("LICENSE", "licence\n");
        write("kept/LICENSE", "licence\n");
        git("add", "LICENSE");
        git("commit", "-qm", "test: licence");
        cli.script(works(autoCommit, () => {
          write("pkg/LICENSE", text);
          if (autoCommit) git("add", "pkg/LICENSE");
        }));
        const run = await runLoop();
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(git("show", "HEAD:pkg/LICENSE")).toBe(text);
        expectFilesUntouched();
      });

      it("keeps a copy the fix session made out of the check and the commit", async () => {
        serverFolder();
        const copies: ScriptedTurn = (call) => {
          write("api/.env", PRIVATE);
          return fixes({ "feature.ts": FIXED })(call);
        };
        cli.script(works(autoCommit), finds, copies, fixes({}));
        const run = await runLoop({ quickReview: { reviews: 1 } });
        expect(cli.invocations[3]!.stdin).toContain("api/.env");
        expect(run.quickReview!.fix!.held?.reason).toMatch(/api\/\.env/);
        expectKeptOut(run, FROM_SERVER, "api/.env");
      });
    });
  });

  it("the fix session may add a file to a folder it stops ignoring, and the check reads it", async () => {
    write(".editor/launch.json", PRIVATE);
    write(".gitignore", `${RULES}.editor/\n`);
    git("commit", "-qam", "test: rules");
    const added = { ".gitignore": `${RULES}.editor/*\n!.editor/settings.json\n`, ".editor/settings.json": "{}\n" };
    cli.script(works(true), finds, fixes({ "feature.ts": FIXED, ...added }), nothingFound);
    const run = await runLoop({ quickReview: { reviews: 1 } });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect([...run.quickReview!.fix!.changedFiles].sort()).toEqual([".editor/settings.json", ".gitignore", "feature.ts"]);
    expect(cli.invocations[3]!.stdin).toContain("b/.editor/settings.json");
    expect(git("ls-files", "--", ".editor")).toBe(".editor/settings.json\n");
    expectFilesUntouched();
  });

  it("completes a run with quick review on that leaves the files ignored", async () => {
    await configure({ autoCommit: false });
    cli.script(works(false), finds, fixes({ "feature.ts": FIXED }), nothingFound);
    const run = await runLoop({ quickReview: { reviews: 1 } });
    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(git("show", "HEAD:feature.ts")).toBe(FIXED);
    expectFilesUntouched();
  });

  it("does not commit one the executor staged by force", async () => {
    await configure({ autoCommit: false });
    cli.script(works(false, () => git("add", "-f", "local.log")));
    const run = await runLoop();
    expect(run.status).toBe("failed");
    expect(run.unignored).toEqual({ paths: ["local.log"] });
    expect(git("ls-tree", "-r", "--name-only", "HEAD")).not.toContain("local.log");
    expect(read("local.log")).toBe(PRIVATE);
  });

  it("leaves one the executor committed, and undoes a fix that edits it", async () => {
    cli.script(works(true, () => git("add", "-f", "local.log")), finds,
      fixes({ "feature.ts": FIXED, "local.log": "FIXER WROTE THIS\n" }), fixes({}));
    const run = await runLoop({ quickReview: { reviews: 1 } });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    const fix = run.quickReview!.fix!;
    // Work, reviewer, fix, repair: no check ran.
    expect(cli.invocations).toHaveLength(4);
    expect(cli.invocations[3]!.stdin).toContain("local.log");
    expect(fix.undone).toMatch(/local\.log/);
    expect(fix.held).toBeUndefined();
    expect(readFileSync(fix.undonePatch!, "utf-8")).not.toMatch(/PRIVATE|FIXER WROTE/);
    for (const call of cli.invocations) expect(call.stdin).not.toMatch(/PRIVATE|FIXER WROTE/);
    expect(read("local.log")).toBe(PRIVATE);
    expect(git("show", "HEAD:local.log")).toBe(PRIVATE);
    expect(git("show", "HEAD:feature.ts")).toBe(WORK);
  });

  it("stages nothing by itself, and says why, when git cannot list what it ignores", async () => {
    await configure({ autoCommit: false });
    gitFails = (args) => args.includes("--ignored=matching");
    cli.script(works(false, dropsRules));
    const run = await runLoop();
    expectFilesUntouched();
    expect(run.status).toBe("failed");
    expect(run.error).toContain("could not tell which files git ignored before the run, so it staged nothing by itself");
    expect(run.error).toContain("no-such-option");
    expect(git("diff", "--cached", "--name-only")).toBe("");
  });

  it("the commit timer commits none of them", async () => {
    const { startCommitMsgWatcher } = await import("../../src/agent/lifecycle/commit-msg-watcher.js");
    const { readIgnoredBeforeRun } = await import("../../src/agent/analysis/ignored-before-run.js");
    const ignoredBefore = await readIgnoredBeforeRun(projectDir);
    git("add", "-f", "local.log");
    write(".hench-commit-msg.txt", "feat: x\n");
    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 20, ignoredBefore });
    try {
      await vi.waitFor(() => expect(vi.mocked(console.log).mock.calls.flat().join("\n"))
        .toMatch(/Auto-commit refused: git ignored staged files before the run: local\.log/), { timeout: 10_000 });
    } finally {
      watcher.cancel();
    }
    expect(watcher.didAutoCommit()).toBe(false);
    expect(git("log", "--all", "--format=%H", "--", "local.log")).toBe("");
    expect(existsSync(join(projectDir, ".hench-commit-msg.txt"))).toBe(true);
  });

  it("a rollback after a rejected diff keeps them, with the rule's removal committed", async () => {
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    cli.script((call) => {
      const turn = works(true, dropsRules)(call);
      write("scratch.ts", "the agent's\n");
      return turn;
    });
    const run = await runLoop({ approveDiff: true, autonomous: false, yes: false });
    const offer = questions.find((text) => /Revert them/.test(text))!;
    expect(offer).toContain("scratch.ts");
    expect(offer).not.toMatch(/local\.log|kept/);
    expect(run.status).toBe("failed");
    expect(existsSync(join(projectDir, "scratch.ts"))).toBe(false);
    expectFilesUntouched();
  });

  it("a rollback after a rejected diff keeps a private file the run moved", async () => {
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    write(".gitignore", `${RULES}server/.env\n`);
    write("server/app.ts", "export const app = 1;\n");
    write("server/.env", PRIVATE);
    git("add", ".gitignore", "server");
    git("commit", "-qm", "test: server");
    await configure({ autoCommit: false });
    cli.script(works(false, () => git("mv", "server", "api")));
    const run = await runLoop({ approveDiff: true, autonomous: false, yes: false });
    const offer = questions.find((text) => /Revert them/.test(text))!;
    expect(offer).toContain("feature.ts");
    expect(offer).not.toContain("api/.env");
    expect(run.status).toBe("failed");
    expect(existsSync(join(projectDir, "feature.ts"))).toBe(false);
    expect(read("server/app.ts")).toBe("export const app = 1;\n");
    expect(read("api/.env")).toBe(PRIVATE);
    expectFilesUntouched();
  });

  it.each([
    ["refused", { "skip-test-gate": "true" }],
    // No trusted test command: the run fails before the refusal.
    ["failed for another reason", {}],
  ])("fail-forward commits none of them and stops the loop after a run %s", async (_label, flags) => {
    writeFileSync(join(rexDir, "prd.md"), serializeDocument({
      schema: "rex/v1", title: "Test",
      items: ["task-1", "task-2"].map((id) => ({ id, title: id, status: "pending", level: "task", priority: "high" })),
    } as never), "utf-8");
    write(".n-dx.json", JSON.stringify({ features: { git: { failForward: true } } }));
    git("add", ".n-dx.json", ".rex");
    git("commit", "-qm", "test: fail-forward");
    cli.script(works(true, dropsRules), works(true));
    const { cmdRun } = await import("../../src/cli/commands/run.js");

    await cmdRun(projectDir, { auto: "true", loop: "true", ...flags });

    expect(cli.invocations).toHaveLength(1);
    expectFilesUntouched();
    expect(git("log", "--format=%s")).not.toContain("fail-forward commit");
    expect(vi.mocked(console.log).mock.calls.flat().join("\n"))
      .toMatch(/Stopping the loop: [^]*2 path\(s\) git ignored before the run now show[^]*kept\/\n\s*local\.log\n/);
  });
});
