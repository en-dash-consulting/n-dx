/**
 * Every process the desktop runs: `ndx start <dir>` when no hub runs, the
 * bounded probes that find `ndx` and Node — `--version` runs and one read of
 * the login shell's PATH — and the sealed Mac app's `codesign --verify` of
 * its own bundle.
 *
 * The only module in the desktop that touches `node:child_process`
 * (packages/core/child-process-allowlist.json). No shell parses anything the
 * app passes: arguments are argv, and the login-shell script is a constant.
 *
 * `ndx start` is detached into its own process group with no stdio and
 * unref'd, so neither quitting the app nor a signal to its group reaches it:
 * it brings the hub up, registers the project and exits, and the hub it leaves
 * behind belongs to the user, not to the app. Called only after `hub.pid` was
 * found naming no live hub — `ndx start` may replace a hub it judges stale,
 * and the desktop must never be the reason a live one is replaced. Never with
 * `--replace-hub`.
 */

import { spawn } from "node:child_process";

export type SpawnEnv = Record<string, string | undefined>;

export interface StartHubRequest {
  ndxBin: string;
  projectDir: string;
  /** Passed as `--port=<n>` when the launch asked for a specific hub port. */
  port: number | null;
  /** The child's environment: PATH must reach the `node` the `ndx` script runs under. */
  env?: SpawnEnv;
}

export interface StartedHub {
  /** Resolves with the exit code when `ndx start` exits (null when a signal ended it). */
  exited: Promise<number | null>;
}

export function startHubArgs({ projectDir, port }: StartHubRequest): string[] {
  return ["start", ...(port === null ? [] : [`--port=${port}`]), projectDir];
}

/** Resolves once the process has started; rejects when it cannot (no such binary). */
export function startHubDetached(request: StartHubRequest): Promise<StartedHub> {
  return new Promise((resolve, reject) => {
    const child = spawn(request.ndxBin, startHubArgs(request), {
      cwd: request.projectDir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      ...(request.env && { env: request.env }),
    });
    const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve({ exited });
    });
  });
}

export interface RunOptions {
  env?: SpawnEnv;
  timeoutMs?: number;
  /** Output past this many bytes is dropped. */
  maxBytes?: number;
}

export const PROBE_TIMEOUT_MS = 5_000;
const PROBE_MAX_BYTES = 64 * 1024;

/**
 * Run `file args` with no shell and no stdin, and return its stdout when it
 * exits 0 within the timeout; null otherwise (missing binary, failure,
 * timeout). A timed-out child's process group is killed.
 */
export function runBounded(file: string, args: readonly string[], opts: RunOptions = {}): Promise<string | null> {
  const timeoutMs = opts.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? PROBE_MAX_BYTES;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const child = spawn(file, args, {
      stdio: ["ignore", "pipe", "ignore"],
      // Its own group, so a timeout also ends what a login shell started.
      detached: true,
      windowsHide: true,
      ...(opts.env && { env: opts.env }),
    });
    let out = "";
    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk: string) => {
      if (out.length < maxBytes) out += chunk.slice(0, maxBytes - out.length);
    });
    const timer = setTimeout(() => {
      if (child.pid !== undefined) killGroup(child.pid);
      finish(null);
    }, timeoutMs);
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code === 0 ? out : null));
  });
}

export type SignatureCheck = { ok: true } | { ok: false; reason: string; timedOut: boolean };

/** How long the app's own signature check may take: a deep check reads the whole bundle. */
export const SIGNATURE_TIMEOUT_MS = 60_000;

/**
 * `codesign <args>` (from sealed-app.ts's `codesignVerifyArgs`), as the sealed
 * Mac app's check of its own bundle before it starts n-dx. Not ok on a non-zero
 * exit, a timeout or a missing `codesign`, with codesign's own words.
 */
export function verifyCodeSignature(args: readonly string[], timeoutMs = SIGNATURE_TIMEOUT_MS): Promise<SignatureCheck> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: SignatureCheck) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const child = spawn("/usr/bin/codesign", args, { stdio: ["ignore", "ignore", "pipe"], detached: true, windowsHide: true });
    let err = "";
    child.stderr.setEncoding("utf-8");
    child.stderr.on("data", (chunk: string) => {
      if (err.length < PROBE_MAX_BYTES) err += chunk.slice(0, PROBE_MAX_BYTES - err.length);
    });
    const timer = setTimeout(() => {
      if (child.pid !== undefined) killGroup(child.pid);
      finish({ ok: false, reason: `the check did not finish within ${Math.round(timeoutMs / 1000)} s`, timedOut: true });
    }, timeoutMs);
    child.once("error", (e) => finish({ ok: false, reason: `codesign could not run (${(e as NodeJS.ErrnoException).code ?? e.message})`, timedOut: false }));
    child.once("close", (code) => finish(code === 0 ? { ok: true } : { ok: false, reason: err.trim().split("\n").slice(-2).join(" ") || `codesign exited ${code}`, timedOut: false }));
  });
}

/** SIGKILL a probe's process group. ESRCH means every member already exited. */
function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
  }
}

/** Marks the PATH line in a login shell's output, apart from anything its rc files print. */
export const LOGIN_PATH_MARKER = "__NDX_DESKTOP_PATH__";

/**
 * Prints PATH after the rc files ran. Constant: nothing from the app or a
 * repository reaches the shell. `-i` as well as `-l`, because nvm and most
 * version managers set PATH in the interactive rc file (`.zshrc`).
 */
export const LOGIN_PATH_SCRIPT = `printf '\\n${LOGIN_PATH_MARKER}%s\\n' "$PATH"`;

/** The PATH a login shell printed, or null. The output is data: only the marked line is read, never run. */
export function parseLoginShellPath(output: string): string | null {
  const line = output.split(/\r?\n/).find((l) => l.startsWith(LOGIN_PATH_MARKER));
  const path = line?.slice(LOGIN_PATH_MARKER.length).trim();
  return path ? path : null;
}

/** The PATH `shell` sets up as an interactive login shell, within the probe timeout. */
export async function readLoginShellPath(shell: string, opts: RunOptions = {}): Promise<string | null> {
  const output = await runBounded(shell, ["-i", "-l", "-c", LOGIN_PATH_SCRIPT], opts);
  return output === null ? null : parseLoginShellPath(output);
}
