/**
 * A whole `hench run --keep-unsaved` in a process of its own, with a shell
 * script as the agent, for what only a process can show: signals, and what is
 * left when it has ended. Reads the built CLI, like the other tests that spawn
 * it.
 */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, vi } from "vitest";
import { hermeticEnv } from "../../../../tests/hermetic-harness.mjs";
import type { KeepUnsavedProject } from "./keep-unsaved-project.js";

export const HENCH_CLI = join(import.meta.dirname, "../../dist/cli/index.js");

export interface RealRun {
  /** What it has printed so far, both streams. */
  output(): string;
  /** To its whole process group, as a terminal sends one. */
  kill(signal: NodeJS.Signals): void;
  ended: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

/** Write an executable shell script among the run's own files, which git ignores. */
export function script(p: KeepUnsavedProject, name: string, ...lines: string[]): string {
  const path = join(p.henchDir, "runs", name);
  mkdirSync(join(p.henchDir, "runs"), { recursive: true });
  writeFileSync(path, ["#!/bin/sh", ...lines, ""].join("\n"));
  chmodSync(path, 0o755);
  return path;
}

/** Shell lines that tell the test their process id under `name`, for {@link pidOf}. */
export const announce = (name: string): string => `echo $$ > .git/${name}.tmp && mv .git/${name}.tmp .git/${name}`;

const announced = (p: KeepUnsavedProject, name: string): string => join(p.projectDir, ".git", name);

/** Wait until a hook or the agent of `run` has said its id. */
export async function pidOf(p: KeepUnsavedProject, name: string, run: Pick<RealRun, "output">): Promise<number> {
  await vi.waitFor(() => expect(existsSync(announced(p, name)), run.output()).toBe(true), { timeout: 30_000, interval: 20 });
  return Number(readFileSync(announced(p, name), "utf-8"));
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const realGit = (): string => execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf-8" }).trim();

/** The command of {@link startRealRun}, for a test that starts it another way. */
export function realRun(p: KeepUnsavedProject, turn: readonly string[], ...flags: string[]): { args: string[]; env: NodeJS.ProcessEnv } {
  const session = JSON.stringify({ type: "system", subtype: "init", session_id: "s" });
  const result = JSON.stringify({ type: "result", subtype: "success", session_id: "s", result: "Done.", num_turns: 1 });
  const agent = script(
    p, "claude",
    "case \"$*\" in *--version*) echo '2.1.0 (Claude Code)'; exit 0;; esac",
    "cat > /dev/null", `echo '${session}'`, ...turn, `echo '${result}'`,
  );
  return {
    args: [HENCH_CLI, "run", "--task=task-1", "--auto", "--yes", "--skip-test-gate", "--keep-unsaved", ...flags, p.projectDir],
    env: {
      ...hermeticEnv({ CLAUDE_CLI_PATH: agent, NO_COLOR: "1", NDX_SANDBOX: "off" }),
      // The script above, and never a real `claude` of this computer.
      PATH: [join(p.henchDir, "runs"), dirname(process.execPath), dirname(realGit()), "/usr/bin", "/bin"].join(":"),
    },
  };
}

export function startRealRun(
  p: KeepUnsavedProject,
  opts: { turn?: readonly string[]; flags?: readonly string[] } = {},
): RealRun {
  const { args, env } = realRun(p, opts.turn ?? [], ...opts.flags ?? []);
  const child = spawn(process.execPath, args, {
    cwd: p.projectDir, env, stdio: ["ignore", "pipe", "pipe"], detached: true,
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
  return {
    output: () => output,
    kill: (signal) => { process.kill(-child.pid!, signal); },
    ended: new Promise((done, fail) => {
      child.on("error", fail);
      child.on("close", (code, signal) => done({ code, signal }));
    }),
  };
}

/** Every git command of the runs that follow waits once the returned function was called. */
export function slowGit(p: KeepUnsavedProject): () => void {
  const flag = join(p.henchDir, "runs", "slow");
  script(p, "git", `if [ -e '${flag}' ]; then sleep 30; fi`, `exec '${realGit()}' "$@"`);
  return () => writeFileSync(flag, "");
}

/**
 * Once the agent or a hook has said its id as "ready", the `nth` git command
 * with `word` among its arguments says its own as "git" and waits a second.
 * With `lasting` so do the ones after it, as "git2" and so on.
 */
export function pauseGitAt(p: KeepUnsavedProject, word: string, nth = 1, lasting = false): void {
  const [ready, paused, seen] = ["ready", "git", "seen"].map((name) => announced(p, name));
  script(
    p, "git",
    `if [ -e '${ready}' ]; then case " $* " in *' ${word} '*)`,
    `  echo "$*" >> '${seen}'`,
    `  n=$(($(wc -l < '${seen}') - ${nth} + 1))`,
    `  if [ $n -eq 1 ]; then echo $$ > '${paused}'; sleep 1; elif [ $n -gt 1 ] && ${lasting}; then echo $$ > '${paused}'$n; sleep 1; fi;;`,
    "esac; fi",
    `exec '${realGit()}' "$@"`,
  );
}

/**
 * `script` runs a command in a pseudo-terminal; its arguments differ between
 * BSD and Linux. The `cat` gives it a pipe to read from, which the BSD one asks for.
 */
const SCRIPT = "/usr/bin/script";
const isMac = process.platform === "darwin";

/** Whether this machine opens a terminal: a sandbox can refuse it. */
export function hasTerminal(): boolean {
  if (process.platform === "win32" || !existsSync(SCRIPT)) return false;
  const args = isMac ? "-q /dev/null /bin/echo READY" : "-qec '/bin/echo READY' /dev/null";
  const probe = spawnSync("/bin/sh", ["-c", `/bin/cat | ${SCRIPT} ${args}`], { encoding: "utf8", input: "", timeout: 10_000 });
  return probe.stdout?.includes("READY") ?? false;
}

/**
 * {@link startRealRun} in a terminal of its own, which `close` closes. Turning
 * raw mode off once it is closed always fails, as it does now and then by
 * itself, and says so as "closed", for {@link pidOf}.
 */
export function openTerminal(p: KeepUnsavedProject, turn: readonly string[], ...flags: string[]): { output(): string; close(): void } {
  const { args, env } = realRun(p, turn, ...flags);
  const preload = `import { writeFileSync } from "node:fs";
    import { ReadStream } from "node:tty";
    const real = ReadStream.prototype.setRawMode;
    ReadStream.prototype.setRawMode = function (isRaw) {
      if (isRaw || !this.readableEnded) return real.call(this, isRaw);
      writeFileSync(${JSON.stringify(announced(p, "closed"))}, String(process.pid));
      this.emit("error", Object.assign(new Error("setRawMode EBADF"), { code: "EBADF", syscall: "setRawMode" }));
      return this;
    };`;
  env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(preload)}`;
  const quoted = [process.execPath, ...args].map((arg) => `'${arg}'`).join(" ");
  const command = script(p, "in-terminal", `exec ${quoted}`);
  const inTerminal = isMac ? `/bin/cat | ${SCRIPT} -q /dev/null '${command}'` : `/bin/cat | ${SCRIPT} -qec '${command}' /dev/null`;
  // A group of its own, which holds the terminal's outer end and not what runs in it.
  const child = spawn("/bin/sh", ["-c", inTerminal], { cwd: p.projectDir, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
  return { output: () => output, close: () => { process.kill(-child.pid!, "SIGKILL"); } };
}
