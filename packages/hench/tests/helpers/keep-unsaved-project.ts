/**
 * A real repository with a person's unsaved files and a stand-in agent, for
 * whole `--keep-unsaved` runs: the pre-run step, the record, then `cliLoop`,
 * in the order `cmdRun` does them.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { vi } from "vitest";
import { cleanupProjectDir, commitGitFixtureBaseline } from "./index.js";
import {
  createScriptedClaudeCli,
  setupScriptedProject,
  initLine,
  resultLine,
  type ScriptedClaudeCli,
  type ScriptedTurn,
} from "./scripted-claude-cli.js";
import { loadConfig, saveConfig } from "../../src/store/config.js";
import type { RunRecord } from "../../src/schema/index.js";

const SESSION = "sess-keep-unsaved";

export class KeepUnsavedProject {
  /** Everything printed since the start, one string. */
  readonly printed: string[] = [];
  readonly cleanup: string[] = [];
  taskId = "task-1";

  constructor(
    public projectDir: string,
    public henchDir: string,
    public rexDir: string,
    readonly cli: ScriptedClaudeCli,
  ) {
    this.cleanup.push(projectDir);
  }

  git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: this.projectDir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
  gitWith = (env: NodeJS.ProcessEnv, ...args: string[]): string =>
    execFileSync("git", args, { cwd: this.projectDir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], env });
  put = (path: string, text: string): void => {
    mkdirSync(dirname(join(this.projectDir, path)), { recursive: true });
    writeFileSync(join(this.projectDir, path), text, "utf-8");
  };
  read = (path: string): string => readFileSync(join(this.projectDir, path), "utf-8");
  remove = (path: string): void => unlinkSync(join(this.projectDir, path));
  head = (): string => this.git("rev-parse", "HEAD").trim();
  output = (): string => this.printed.join("\n");

  /** Index entry and bytes of each path. */
  stateOf(paths: readonly string[]): Record<string, unknown> {
    return Object.fromEntries(paths.map((path) => [path, {
      index: this.git("ls-files", "-s", "--", path),
      file: existsSync(join(this.projectDir, path)) ? readFileSync(join(this.projectDir, path), "hex") : "absent",
    }]));
  }

  /** `other.txt` changed, `keep.txt` staged, `notes.txt` new. */
  leaveUnsavedFiles(): void {
    this.put("other.txt", "the person's edit\n");
    this.put("keep.txt", "the person's staged edit\n");
    this.git("add", "keep.txt");
    this.put("notes.txt", "the person's notes\n");
  }

  /** The project is this folder of the repository from here on. */
  moveInto(folder: string): void {
    this.projectDir = join(this.projectDir, folder);
    this.henchDir = join(this.projectDir, ".hench");
    this.rexDir = join(this.projectDir, ".rex");
  }

  /** The git directory of this worktree. */
  gitDir = (): string => resolve(this.projectDir, this.git("rev-parse", "--git-dir").trim());

  /** Install a hook. The test setup points the global hooksPath at an empty folder; this repository opts back in. */
  hook(name: string, ...lines: string[]): void {
    const dir = resolve(this.projectDir, this.git("rev-parse", "--git-common-dir").trim(), "hooks");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), ["#!/bin/sh", ...lines, ""].join("\n"));
    chmodSync(join(dir, name), 0o755);
    this.git("config", "core.hooksPath", dir);
  }

  async setAutoCommit(autoCommit: boolean): Promise<void> {
    await saveConfig(this.henchDir, { ...(await loadConfig(this.henchDir)), autoCommit });
  }

  /** The agent's session: its own work, then `extra`, then the message for hench's commit. */
  agent = (extra: () => void = () => {}, message: string | null = "feat: the app"): ScriptedTurn => () => {
    this.put("app.txt", "the run's change\n");
    this.put("new.txt", "the run's new file\n");
    this.git("add", "--", "app.txt");
    extra();
    if (message !== null) this.put(".hench-commit-msg.txt", `${message}\n`);
    return { lines: [initLine(SESSION), resultLine(SESSION, "Done.")] };
  };

  /** A session that changes nothing. */
  idle: ScriptedTurn = () => ({ lines: [initLine(SESSION), resultLine(SESSION, "Done.")] });

  /** What `cmdRun` does before the first task with the option: the copy, the pre-run step, then the check. */
  async start() {
    const { performPreRunCommitGateIfNeeded } = await import("../../src/agent/lifecycle/pre-run-commit-gate.js");
    const { beginKeepUnsaved } = await import("../../src/agent/lifecycle/keep-unsaved-start.js");
    const { unsavedBefore, checkBeforeRun } = await beginKeepUnsaved(this.projectDir);
    const gate = await performPreRunCommitGateIfNeeded({
      projectDir: this.projectDir, henchDir: this.henchDir, autonomous: true, yes: true, keepUnsaved: true,
      itemId: this.taskId, unsavedBefore, deps: { isTTY: false },
    });
    await checkBeforeRun(gate === "proceed");
    if (gate !== "proceed") throw new Error("the pre-run step stopped");
    return unsavedBefore;
  }

  /** What `cmdRun` does at the end, whatever way the run ended. */
  async end(): Promise<void> {
    const { endKeepUnsaved } = await import("../../src/agent/lifecycle/keep-unsaved-start.js");
    await endKeepUnsaved(this.projectDir);
  }

  /** A whole `hench run`. Gives back its error and the runs it recorded, oldest first. */
  async cmd(flags: Record<string, string> = {}): Promise<{ error?: Error; runs: RunRecord[] }> {
    const { cmdRun } = await import("../../src/cli/commands/run.js");
    const { listRuns } = await import("../../src/store/runs.js");
    const binary = join(this.henchDir, "runs", "claude");
    mkdirSync(dirname(binary), { recursive: true });
    writeFileSync(binary, "#!/bin/sh\n");
    chmodSync(binary, 0o755);
    vi.stubEnv("CLAUDE_CLI_PATH", binary);
    const priorExitCode = process.exitCode;
    const task: Record<string, string> = flags.loop || flags.iterations ? {} : { task: this.taskId };
    const error = await cmdRun(this.projectDir, {
      auto: "true", yes: "true", "keep-unsaved": "true", "skip-test-gate": "true", ...task, ...flags,
    }).then(() => undefined, (err: Error) => err);
    process.exitCode = priorExitCode;
    const runs = (await listRuns(this.henchDir)).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    return { ...(error ? { error } : {}), runs };
  }

  /** Every copy of unsaved files in this repository, by run id. */
  copies(): string[] {
    const dir = this.copiesDir();
    return existsSync(dir) ? readdirSync(dir).sort() : [];
  }
  copiesDir = (): string => join(resolve(this.projectDir, this.git("rev-parse", "--git-common-dir").trim()), "ndx", "unsaved");

  async run(opts: { keepUnsaved?: boolean; [key: string]: unknown } = {}): Promise<RunRecord> {
    const { keepUnsaved, ...extra } = opts;
    const { resolveStore } = await import("@n-dx/rex");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const unsavedBefore = keepUnsaved ? await this.start() : undefined;
    try {
      const result = await cliLoop({
        config: (await loadConfig(this.henchDir)) as never,
        store: await resolveStore(this.rexDir),
        projectDir: this.projectDir,
        henchDir: this.henchDir,
        taskId: this.taskId,
        autonomous: true,
        yes: true,
        ...(unsavedBefore ? { unsavedBefore } : {}),
        ...extra,
      });
      return result.run;
    } finally {
      await this.end();
    }
  }

  /** Paths of every commit since `from`, the plan's own left out. */
  committedSince(from: string): string[] {
    const out = this.git("log", "--no-renames", "--name-only", "-z", "--format=", `${from}..HEAD`);
    return [...new Set(out.split("\0").map((p) => p.trim()).filter(Boolean))].filter((p) => !p.includes(".rex/")).sort();
  }

  /** Files whose index entry is not what the last commit holds. */
  staged = (): string[] =>
    this.git("diff", "--cached", "--name-only", "-z", "--no-renames").split("\0").filter(Boolean).sort();

  async dispose(): Promise<void> {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const dir of this.cleanup) await cleanupProjectDir(dir);
  }
}

/** A project with `app`, `other` and `keep.txt` committed, console captured and the vendor CLI scripted. */
export async function setupKeepUnsavedProject(prefix = "hench-keep-"): Promise<KeepUnsavedProject> {
  vi.resetModules();
  const dirs = await setupScriptedProject(prefix);
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  const cli = createScriptedClaudeCli(actual.spawn);
  vi.doMock("node:child_process", () => ({ ...actual, spawn: cli.spawn }));

  const project = new KeepUnsavedProject(dirs.projectDir, dirs.henchDir, dirs.rexDir, cli);
  for (const method of ["log", "error", "warn"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { project.printed.push(args.join(" ")); });
  }
  await project.setAutoCommit(false);
  project.put(".gitignore", ".run-logs/\n.hench/runs/\n.hench/locks/\n.rex/execution-log*.jsonl\n.rex/.cache/\n");
  project.git("rm", "-q", "--cached", ".rex/execution-log.jsonl");
  for (const name of ["app", "other", "keep"]) project.put(`${name}.txt`, `${name} line one\nline two\n`);
  // The store's first load rewrites a legacy plan; done here, a test's plan files are only its own.
  commitGitFixtureBaseline(project.projectDir);
  return project;
}

/** Run git where a non-zero exit is expected. */
export function gitMayFail(cwd: string, ...args: string[]): void {
  spawnSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_EDITOR: "true" } });
}
