/**
 * Centralized process execution abstraction.
 *
 * Generic child-process helpers that any n-dx package can use instead of
 * importing `execFile` / `execFileSync` directly from `node:child_process`.
 *
 * By centralizing execution here — in the foundation layer — domain packages
 * (rex, sourcevision) and execution packages (hench, web) get consistent
 * timeout, buffer, and error-handling behaviour without duplicating the
 * same `execFile` callback boilerplate.
 *
 * ## Scope
 *
 * Three complementary patterns:
 *
 * 1. **Fire-and-collect** (`exec`, `execStdout`, `execShellCmd`) — run a
 *    command, wait for it to finish, return structured output.
 *    `execShellCmd` is the only sanctioned way to run a shell command STRING:
 *    it resolves a shell that exists on the platform rather than assuming
 *    `sh`, which does not resolve on Windows outside a POSIX environment.
 * 2. **Spawn-and-delegate** (`spawnTool`) — spawn a Node script with
 *    inherited stdio (or piped output), wait for its exit code.
 * 3. **Windows-safe CLI spawn** (`spawnCli`) — spawn a CLI binary via
 *    `cmd.exe` on Windows and plain `spawn` elsewhere. Returns the live
 *    ChildProcess. Fixes GH #37 (EINVAL), #68 (spaces), #69 (DEP0190).
 *
 * Patterns 1 and 2 return structured results and never reject unexpectedly.
 * For streaming use-cases (e.g. Claude CLI), prefer `spawnCli`.
 *
 * @module @n-dx/llm-client/exec
 */

import { execFile, execFileSync, spawn } from "node:child_process";
import type { ChildProcess, ExecFileSyncOptions, StdioOptions } from "node:child_process";
import { existsSync, realpathSync, openSync, closeSync } from "node:fs";
// Aliased: `resolve` is the conventional name for a Promise executor argument
// throughout this file, and the import would be shadowed inside every one.
import { dirname, isAbsolute, join, resolve as resolvePath, win32 } from "node:path";
import { logCliInvocation } from "./cli-log.js";
import { isBareCommandName, noCwdSearchEnv, pathOnlyEnv, resolveCommandOnPath } from "./command-path.js";
import { forwardsInterrupts, processInterruptForwarder } from "./interrupt-forwarding.js";
import { parentWatchSpawnOptions, terminateProcessTree, treeKillSpawnOptions } from "./process-tree.js";
import type { TreeKillResult } from "./process-tree.js";
import { PARENT_CHANNEL_ENV, PARENT_PID_ENV } from "./parent-watch.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Result from a command execution with full output details. */
export interface ExecResult {
  stdout: string;
  stderr: string;
  /** null when the process was killed (e.g. timeout). */
  exitCode: number | null;
  error: Error | null;
  /**
   * Whether the command actually started.
   *
   * `false` means it never ran — the binary or shell could not be spawned
   * (ENOENT and friends), or `spawn` rejected the options synchronously. The
   * accompanying `exitCode` is 1 and `stdout`/`stderr` are empty, which is
   * indistinguishable from a real failing exit unless this flag is consulted:
   * a caller that infers pass/fail from `exitCode` alone reports "your tests
   * failed" for a suite that was never launched.
   *
   * `true` means the process ran and its outcome is in `exitCode` — including
   * a non-zero exit, and including `null` for a kill or timeout. A shell that
   * launched and then reported `command not found` is `launched: true`: the
   * shell ran, and its non-zero exit is a real result.
   *
   * Required rather than optional so every construction site has to state it.
   */
  launched: boolean;
  /**
   * What the tree kill could see of the process table, when this command was
   * stopped by its timeout, its abort signal or `maxBuffer` under `treeKill`. Absent otherwise,
   * including when the kill itself threw. A result that is not `complete` means
   * descendants may still be running; see {@link TreeKillResult}.
   */
  treeKill?: TreeKillResult;
}

/** Options shared by all exec helpers. */
export interface ExecOptions {
  /** Working directory for the child process. */
  cwd: string;
  /** Timeout in milliseconds. */
  timeout: number;
  /** Maximum output buffer in bytes. Defaults to 1 MiB. */
  maxBuffer?: number;
  /** Environment variables for the child process. Defaults to inheriting parent env. */
  env?: NodeJS.ProcessEnv;
  /**
   * Optional live-output callback, invoked with each stdout/stderr chunk as
   * it arrives — in addition to (not instead of) the final buffered result.
   * Purely additive: omitting it preserves existing buffered-only behavior.
   */
  onData?: (stream: "stdout" | "stderr", chunk: string) => void;
  /**
   * Text written to the child's stdin, which is then closed. Without it stdin
   * is closed at once. A child that exits before reading all of it (EPIPE)
   * reports through its own exit status; any other write error fails a
   * command that exited 0.
   */
  input?: string;
  /**
   * On timeout, terminate the command's whole process tree rather than only the
   * process that was spawned. Defaults to true.
   *
   * On POSIX this detaches the child into its own process group, which is what
   * lets a timeout reach grandchildren. The terminal's Ctrl-C does not cross that
   * boundary by itself, so `exec` forwards it for the child's lifetime — see
   * {@link processInterruptForwarder}. Opting out means a timeout may leave
   * descendants running.
   */
  treeKill?: boolean;
  /**
   * Windows only: start the child without a console window (CREATE_NO_WINDOW).
   * Defaults to true. A parent that has no console itself — the hub, the
   * background dashboard, `sv narrate`, or any child they spawned hidden —
   * would otherwise hand every command its own visible window. Nothing in
   * n-dx runs an interactive child through `exec`, so there is no reason to
   * turn it off; the option exists so a caller can say so deliberately.
   */
  windowsHide?: boolean;
  /**
   * Stop the command when this signal aborts, its process tree included under
   * {@link treeKill}. Resolves `exitCode: null` with a `killed: true` error, like
   * an outside signal. A signal already aborted never spawns: `launched: false`.
   */
  signal?: AbortSignal;
  /**
   * BETA, default OFF. On timeout, freeze the process tree with SIGSTOP and prove
   * it is stopped before killing it, instead of signalling and sweeping. POSIX
   * only; no effect on Windows, which has no pure-JS pause.
   *
   * Defaults to {@link isPosixFreezeKillEnabled}, i.e. the NDX_POSIX_FREEZE_KILL
   * environment flag, so it stays off unless explicitly enabled. It is gated
   * because the sweep it replaces has been exercised far more: the freeze path's
   * unit coverage injects its seams, and its real-process behaviour on POSIX is
   * not yet proven in CI. Pass explicitly to override the flag either way.
   */
  freeze?: boolean;
  /**
   * Called once, synchronously, as soon as the child has a pid. `group` is
   * true when the child leads its own process group (detached under
   * {@link treeKill} on POSIX), so `pid` is also the group id. Not called
   * when nothing was spawned. Omitting it changes nothing.
   */
  onSpawn?: (child: { pid: number; group: boolean }) => void;
  /**
   * @internal Override platform detection — for unit tests only.
   * Production callers must never pass this.
   */
  _platform?: NodeJS.Platform;
  /**
   * @internal Pass `windowsVerbatimArguments` through to `spawn`. Set by
   * {@link execShellCmd} for the cmd.exe path, whose command line is
   * self-quoted and must not be re-quoted by Node. Callers wanting a shell
   * should use {@link execShellCmd} rather than setting this by hand.
   */
  _windowsVerbatimArguments?: boolean;
  /**
   * @internal Override the win32 POSIX-shell probe — for unit tests only.
   * Skips the `where sh` lookup and forces {@link execShellCmd} down the
   * POSIX (`true`) or cmd.exe (`false`) branch. Production callers must
   * never pass this.
   */
  _posixShellAvailable?: boolean;
}

/**
 * Whether the BETA freeze-verify-kill timeout path is enabled.
 *
 * Off unless `NDX_POSIX_FREEZE_KILL` is 1/true/yes. Follows the opt-in shape
 * already used by NDX_DEBUG and core's isLifecycleDebugEnabled, so an operator can
 * enable it for a single run without touching config; `ndx work` also sets it from
 * the `experimental.posixFreezeTreeKill` project setting.
 *
 * Exported so the flag has exactly one definition and can be asserted directly.
 */
export function isPosixFreezeKillEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.NDX_POSIX_FREEZE_KILL;
  return value === "1" || value === "true" || value === "yes";
}

// ---------------------------------------------------------------------------
// Default
// ---------------------------------------------------------------------------

const DEFAULT_MAX_BUFFER = 1024 * 1024; // 1 MiB

// ---------------------------------------------------------------------------
// Core exec
// ---------------------------------------------------------------------------

/**
 * Execute a command and return structured output.
 *
 * This is the primary abstraction — all other helpers build on it.
 * Resolves (never rejects) so callers can inspect exitCode/error directly.
 *
 * ## Timeout semantics
 *
 * A reported timeout means the command has actually stopped, descendants
 * included. That requires owning both halves: the timer (execFile's own `timeout`
 * signals the spawned process only, so anything it started kept running while the
 * caller had already been told the command was done) and the spawn (execFile
 * cannot make the child a process-group leader, because it drops the `detached`
 * option). Hence spawn plus manual buffering here. See {@link terminateProcessTree};
 * opt out with `treeKill: false`.
 *
 * `exitCode: null` remains the timeout signal.
 *
 * ## Interrupt semantics
 *
 * Detaching the child costs it the terminal's Ctrl-C, which is delivered to a
 * process group rather than a process. So for as long as a detached child is
 * alive, a SIGINT arriving here is forwarded to its group — see
 * {@link forwardsInterrupts}. Nothing is installed for a child that shares this
 * process's group, because the terminal already reaches it.
 */
export function exec(
  cmd: string,
  args: string[],
  opts: ExecOptions,
): Promise<ExecResult> {
  const {
    cwd,
    timeout,
    maxBuffer = DEFAULT_MAX_BUFFER,
    env,
    onData,
    input,
    treeKill = true,
    windowsHide = true,
    signal: abortSignal,
    onSpawn,
    freeze = isPosixFreezeKillEnabled(env ?? process.env),
    _platform = process.platform as NodeJS.Platform,
    _windowsVerbatimArguments,
  } = opts;

  const display = [cmd, ...args].join(" ");

  return new Promise((resolve) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let releaseInterrupts: (() => void) | undefined;
    let detachAbort: (() => void) | undefined;
    let stdinError: NodeJS.ErrnoException | undefined;

    const finish = (result: ExecResult): void => {
      if (timer) clearTimeout(timer);
      detachAbort?.();
      // Both are cleanup for a child that is done: every path here either never
      // spawned one, or reaches this after it has stopped. Leaving the
      // registration behind would forward a later Ctrl-C to a dead group and,
      // worse, keep suppressing this process's own default SIGINT action.
      releaseInterrupts?.();
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const text = (chunks: Buffer[]): string => Buffer.concat(chunks).toString("utf-8");

    if (abortSignal?.aborted) {
      finish({
        stdout: "",
        stderr: "",
        exitCode: null,
        error: Object.assign(new Error(`Command aborted before it started: ${display}`), { killed: true }),
        launched: false,
      });
      return;
    }

    const spawnOptions = treeKill ? treeKillSpawnOptions(_platform) : {};

    let child: ChildProcess;
    try {
      child = spawn(cmd, args, {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        // No console window on Windows; see ExecOptions.windowsHide.
        windowsHide,
        // This is the reason exec spawns rather than execFile'ing. execFile builds
        // its own options object for spawn and silently drops anything outside its
        // curated set, `detached` included — so on POSIX the child was never a
        // process-group leader, kill(-pid) failed with ESRCH, and only the direct
        // child died while its descendants kept running. Here the option actually
        // arrives.
        ...spawnOptions,
        // Only meaningful on win32, and only set by execShellCmd's cmd.exe
        // path. Undefined elsewhere, which is what spawn already assumes.
        ...(_windowsVerbatimArguments === undefined
          ? {}
          : { windowsVerbatimArguments: _windowsVerbatimArguments }),
      });
    } catch (error) {
      // spawn throws synchronously for invalid arguments (bad cwd type, etc.).
      finish({ stdout: "", stderr: "", exitCode: 1, error: error as Error, launched: false });
      return;
    }

    // The child is its own group leader exactly when it was detached, so its pid
    // IS the group id. Registered off the spawn options rather than a second
    // platform check, so this cannot disagree with how the child was spawned.
    if (forwardsInterrupts(spawnOptions) && child.pid !== undefined) {
      releaseInterrupts = processInterruptForwarder.register(child.pid);
    }
    if (onSpawn && child.pid !== undefined) {
      onSpawn({ pid: child.pid, group: forwardsInterrupts(spawnOptions) });
    }

    /**
     * Stop the command, taking its descendants with it when treeKill is on.
     *
     * `freeze` is the BETA path and defaults OFF: when enabled, POSIX SIGSTOPs the
     * tree and proves it stopped before killing, so a descendant cannot fork its way
     * out from under the kill. That deliberately forfeits a graceful phase — a
     * stopped process cannot act on SIGTERM — which is the right trade once a
     * command has overrun its deadline, but it is newer than the sweep it replaces,
     * so it is opt-in until CI has exercised it against real POSIX processes.
     */
    // A shell can exit while a background worker it started still holds its
    // stdout: "exit" without "close". Telling the tree kill the child leads its
    // group is what lets it stop that worker rather than report nothing to do.
    // Windows has no group: there, not having seen "close" is what tells the
    // tree kill an exited child may have left such a worker behind.
    const spawnedAsGroupLeader = spawnOptions.detached === true;
    let closed = false;
    // One kill per command, and one reason for it: the cause that started the
    // kill is what the call reports. A timeout or abort that lands while the
    // maxBuffer kill runs waits on that kill and leaves its reason alone, and
    // output past the limit during a timeout or abort kill changes nothing.
    let stop: StopReason | undefined;
    let kill: Promise<TreeKillResult | undefined> | undefined;
    const stopChild = (reason: StopReason): Promise<TreeKillResult | undefined> => {
      // Set before the kill starts, so a kill error emitted from inside it
      // already finds a stop of ours.
      stop ??= reason;
      kill ??= (async () => {
        if (treeKill) {
          return terminateProcessTree(child, { platform: _platform, freeze, spawnedAsGroupLeader, outputStillOpen: !closed });
        }
        child.kill("SIGKILL");
        return undefined;
      })();
      return kill;
    };

    /**
     * Settle as killed, for the first stop's reason, once its kill is done,
     * however the kill went. A tree that outlived its kill is surfaced by
     * child-lifecycle's diagnostics, not by hanging the caller.
     *
     * Called by whatever may end a stopped command: the timer and the abort
     * (which must end the call even if the child never closes), and "close" or
     * a kill error (which end a maxBuffer stop: the pipes closing says nothing
     * about the rest of the tree). Deferred a microtask so a kill error emitted
     * from inside stopChild() waits on that kill once it is stored.
     */
    const settleStopped = (reason: StopReason): void => {
      void Promise.resolve()
        .then(() => kill)
        // Best effort — see above. A kill that threw has no result to carry.
        .catch(() => undefined)
        .then((treeKillResult) => {
          finish({
            stdout: text(stdoutChunks),
            stderr: text(stderrChunks),
            exitCode: null,
            error: stopError(reason, display, timeout),
            launched: true,
            ...(treeKillResult ? { treeKill: treeKillResult } : {}),
          });
        });
    };

    /** Stop for `reason` unless already stopping, and settle when that kill ends. */
    const stopThenSettle = (reason: StopReason): void => {
      const first = (stop ??= reason);
      void stopChild(first).catch(() => undefined);
      settleStopped(first);
    };

    // maxBuffer is a ceiling, not a suggestion: past it, stop the command rather
    // than accumulate without bound. Counted in bytes, and chunks are concatenated
    // as Buffers rather than decoded per chunk so a multi-byte character split
    // across two reads cannot be mangled.
    const collect = (chunks: Buffer[], stream: "stdout" | "stderr") => (chunk: Buffer): void => {
      const total = stream === "stdout" ? (stdoutBytes += chunk.length) : (stderrBytes += chunk.length);
      if (total > maxBuffer) {
        if (!stop) {
          // "close" or a kill error settles on this kill and reads its outcome;
          // this handler only keeps a rejection from going unhandled before then.
          void stopChild({ kind: "overflow", stream }).catch(() => undefined);
        }
        return;
      }
      chunks.push(chunk);
    };

    child.stdout?.on("data", collect(stdoutChunks, "stdout"));
    child.stderr?.on("data", collect(stderrChunks, "stderr"));

    // `on`, not `once`: a failed child.kill() also emits "error", possibly more
    // than once in one escalation, and an unheard one would be thrown.
    child.on("error", (error: NodeJS.ErrnoException) => {
      const spawnFailed = error.syscall?.startsWith("spawn") === true;
      if (!spawnFailed) {
        // A stop of ours settles once its kill is done.
        if (stop) return settleStopped(stop);
        // Someone else's kill failed; the command did launch, so "close" reports.
        if (error.syscall === "kill") return;
      }
      // Spawn failure (ENOENT and friends): exitCode 1 as execFile gave, and
      // `launched: false` says the command never started.
      finish({
        stdout: text(stdoutChunks),
        stderr: text(stderrChunks),
        exitCode: 1,
        error,
        launched: false,
      });
    });

    child.once("close", (code: number | null, signal: NodeJS.Signals | null) => {
      closed = true;
      // `exitCode: null` means "killed", per ExecResult. A stop of ours is one
      // way that happens; a signal from outside this process is another, and it
      // reports the same way it always did.
      //
      // When WE stopped the command, it settles only after the kill has
      // finished (settleStopped). Resolving on "close" instead would settle as
      // soon as the direct child's pipes closed — and with `shell: true` that is the
      // moment the SHELL dies, while a grandchild may still be alive holding the cwd
      // and any port it bound. The caller then proceeds against a live tree: on
      // Windows that surfaced as `EBUSY: rmdir` when a test tore its workspace down
      // (hench tests/unit/tools/shell.test.ts), and silently as a leaked process
      // everywhere else. An externally delivered signal is not ours to wait on, so
      // it still reports immediately.
      if (stop) return settleStopped(stop);
      const stdout = text(stdoutChunks);
      const stderr = text(stderrChunks);
      if (signal !== null) {
        finish({
          stdout,
          stderr,
          exitCode: null,
          error: killedError(display, timeout, false, signal),
          launched: true,
        });
        return;
      }

      const exitCode = code ?? 1;
      finish({
        stdout,
        stderr,
        exitCode,
        error:
          exitCode !== 0
            ? Object.assign(new Error(`Command failed: ${display}\n${stderr}`), { code: exitCode })
            : stdinError
              ? Object.assign(new Error(`Writing stdin failed: ${display}: ${stdinError.message}`), { code: stdinError.code })
              : null,
        launched: true,
      });
    });

    if (timeout > 0) {
      timer = setTimeout(() => {
        // The child may never close, so the timer itself must settle the call,
        // including when the kill fails: a rejected kill used to leave nothing
        // to resolve the promise. During an earlier stop's kill this only makes
        // sure that kill ends the call; the reason stays the earlier one.
        stopThenSettle({ kind: "timeout" });
      }, timeout);
    }

    if (abortSignal) {
      const onAbort = (): void => {
        if (settled) return;
        // Like the timeout path, settle only once the tree has been stopped.
        stopThenSettle({ kind: "abort" });
      };
      abortSignal.addEventListener("abort", onAbort, { once: true });
      detachAbort = () => abortSignal.removeEventListener("abort", onAbort);
    }

    // Close the child's stdin immediately. stdio is piped so callers get buffered
    // output, but the parent never writes anything — leaving stdin open makes any
    // child that reads from stdin (e.g. `rex add` calling readStdin() in a
    // non-TTY) hang forever waiting for an EOF that will never arrive.
    if (input === undefined) {
      child.stdin?.end();
    } else {
      child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code !== "EPIPE") stdinError = error;
      });
      child.stdin?.end(input);
    }

    if (onData) {
      child.stdout?.on("data", (chunk: Buffer) => onData("stdout", chunk.toString()));
      child.stderr?.on("data", (chunk: Buffer) => onData("stderr", chunk.toString()));
    }
  });
}

/** Why exec stopped a command. The first cause is the one reported. */
type StopReason =
  | { kind: "overflow"; stream: "stdout" | "stderr" }
  | { kind: "timeout" }
  | { kind: "abort" };

/** The error a command stopped for `reason` settles with. */
function stopError(reason: StopReason, display: string, timeout: number): Error {
  switch (reason.kind) {
    case "overflow":
      return Object.assign(new Error(`${reason.stream} maxBuffer length exceeded`), {
        code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
        killed: true,
      });
    case "timeout":
      return killedError(display, timeout, true, null);
    case "abort":
      return killedError(display, timeout, false, "SIGTERM");
  }
}

/**
 * The error that accompanies `exitCode: null`.
 *
 * execFile always populated `error` when a process was killed — ETIMEDOUT for its
 * own timeout, a `killed: true` error for an outside signal — and callers may
 * branch on it, so the shape is preserved rather than left null.
 */
function killedError(
  display: string,
  timeout: number,
  timedOut: boolean,
  signal: NodeJS.Signals | null,
): Error {
  return timedOut
    ? Object.assign(new Error(`Command timed out after ${timeout}ms: ${display}`), {
        code: "ETIMEDOUT",
        killed: true,
      })
    : Object.assign(new Error(`Command was killed with ${signal}: ${display}`), {
        killed: true,
        signal,
      });
}

/**
 * Execute a command and return stdout only (stderr and errors are silently ignored).
 *
 * Useful for git commands where you only care about the output text.
 */
export function execStdout(
  cmd: string,
  args: string[],
  opts: ExecOptions,
): Promise<string> {
  const { cwd, timeout, maxBuffer = DEFAULT_MAX_BUFFER, env, windowsHide = true } = opts;

  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer, env, windowsHide }, (_error, stdout) => {
      resolve((stdout ?? "").toString());
    });
  });
}

// ---------------------------------------------------------------------------
// Shell resolution (cross-OS)
// ---------------------------------------------------------------------------

/** The shell a command string will be handed to. See {@link buildShellInvocation}. */
export interface ShellInvocation {
  /** Executable to spawn. */
  cmd: string;
  /** Argv for the shell, with the command string already in place. */
  args: string[];
  /**
   * Which shell semantics the command will be interpreted under. `"posix"`
   * gives `sh` behaviour (single quotes, `2>/dev/null`, globs); `"cmd"` gives
   * cmd.exe behaviour, where those do not hold. Callers that need to explain
   * a failure to a human should surface this.
   */
  kind: "posix" | "cmd";
}

/** Memoized result of the win32 `sh` probe — one `where sh` per process. */
let posixShellProbe: boolean | undefined;

/**
 * Whether a POSIX `sh` is resolvable on this machine.
 *
 * Always true off win32. On win32 `sh` exists only when a POSIX environment
 * (Git for Windows, MSYS2, Cygwin) has put it on PATH — which PowerShell and
 * cmd.exe, the default shells, do not. Probed at most once per process
 * because the answer cannot change under us and `where` costs a subprocess.
 */
export function hasPosixShell(platform: NodeJS.Platform): boolean {
  if (platform !== "win32") return true;
  posixShellProbe ??= isExecutableOnPath("sh");
  return posixShellProbe;
}

/**
 * Which shell semantics {@link execShellCmd} will interpret a command under.
 *
 * The single source of the sh-vs-cmd.exe decision: {@link buildShellInvocation}
 * derives its `kind` from this, and a caller that validates a command string
 * *before* handing it to `execShellCmd` (hench's command guard) must ask the
 * same question the same way, or it models one shell while another runs.
 *
 * Defaults resolve for the current process; pass both arguments to make the
 * decision a pure function for tests.
 */
export function resolveShellKind(
  platform: NodeJS.Platform = process.platform as NodeJS.Platform,
  posixShellAvailable: boolean = hasPosixShell(platform),
): ShellInvocation["kind"] {
  return platform === "win32" && !posixShellAvailable ? "cmd" : "posix";
}

/**
 * Decide which shell runs a command string, and how to invoke it.
 *
 * ## Why this is not just `sh -c`
 *
 * `sh -c <command>` was used unconditionally on every platform. On Windows
 * `sh` resolves only inside a POSIX environment, so from PowerShell or
 * cmd.exe the spawn failed with ENOENT — and because {@link exec} reports a
 * spawn failure as `exitCode: 1` with empty output, every caller read "the
 * command ran and failed" for a command that never started. The hench test
 * gate concluded the suite was broken after essentially every task.
 *
 * ## The choice on Windows
 *
 * A POSIX `sh` is PREFERRED when one is genuinely resolvable, and cmd.exe is
 * the fallback. Both directions of that were considered:
 *
 * - Unconditional cmd.exe would be more uniform, but it silently changes the
 *   meaning of every command string on the machines that work today. n-dx's
 *   Windows users have Git for Windows (they need git), so `sh` is present far
 *   more often than not, and callers pass POSIX-flavoured strings — hench's
 *   `run_command` tool passes whatever the model wrote. Switching those to
 *   cmd.exe semantics would trade a loud ENOENT for quiet misinterpretation.
 * - Preferring `sh` keeps those machines byte-identical to POSIX, and gives
 *   the machines that have no `sh` a shell that actually exists.
 *
 * The resulting difference is real and is therefore reported rather than
 * hidden: `kind` names the semantics in force, so a caller can say which
 * shell interpreted a command instead of guessing.
 *
 * cmd.exe is invoked as `cmd.exe /d /s /c "<command>"` with
 * `windowsVerbatimArguments`, the same shape {@link spawnCli} uses: `/s` plus
 * the wrapping quote pair means cmd strips exactly the outer pair and treats
 * the rest verbatim, so quotes inside the caller's command survive. `/d`
 * skips AutoRun registry commands.
 *
 * Pure function — safe to call on any platform, so its tests run everywhere.
 *
 * @param command           The shell command string.
 * @param platform          Target platform.
 * @param posixShellAvailable Whether `sh` is resolvable (see {@link hasPosixShell}).
 */
export function buildShellInvocation(
  command: string,
  platform: NodeJS.Platform,
  posixShellAvailable: boolean,
): ShellInvocation {
  if (resolveShellKind(platform, posixShellAvailable) === "cmd") {
    return { cmd: "cmd.exe", args: ["/d", "/v:off", "/s", "/c", `"${command}"`], kind: "cmd" };
  }
  return { cmd: "sh", args: ["-c", command], kind: "posix" };
}

/**
 * Execute a shell command string, in a shell that exists on this platform.
 *
 * Wraps the command in a shell for glob expansion, pipes, `&&`, etc. Which
 * shell, and why it is not unconditionally `sh -c`, is documented on
 * {@link buildShellInvocation}.
 *
 * Check `launched` on the result before treating a non-zero `exitCode` as a
 * failing command — see {@link ExecResult.launched}.
 */
export function execShellCmd(
  command: string,
  opts: ExecOptions,
): Promise<ExecResult> {
  const platform = opts._platform ?? (process.platform as NodeJS.Platform);
  const shell = buildShellInvocation(
    command,
    platform,
    opts._posixShellAvailable ?? hasPosixShell(platform),
  );
  return exec(shell.cmd, shell.args, {
    ...opts,
    // The cmd.exe command line is self-quoted above; Node re-quoting it would
    // break the outer pair that /s depends on.
    ...(shell.kind === "cmd" ? { _windowsVerbatimArguments: true } : {}),
  });
}

/**
 * git's repository-location variables. Any of them makes git answer for the
 * repository it names instead of the one containing cwd — a process started
 * from a git hook inherits GIT_DIR and GIT_INDEX_FILE, for one.
 */
const REPO_LOCATION_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_PREFIX",
] as const;

/**
 * The environment for a git helper that takes an explicit cwd: the inherited
 * one minus {@link REPO_LOCATION_VARS} and any `drop` names, so git answers
 * for cwd. Config variables (GIT_CONFIG_PARAMETERS, GIT_CONFIG_COUNT/KEY/VALUE)
 * stay: they carry the host's policy, such as safe.bareRepository=explicit.
 * Names compare case-insensitively on Windows, where the environment does.
 */
function cwdGitEnv(drop: readonly string[] = []): NodeJS.ProcessEnv {
  const names = new Set([...REPO_LOCATION_VARS, ...drop]);
  const fold = process.platform === "win32";
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (names.has(fold ? key.toUpperCase() : key)) delete env[key];
  }
  return env;
}

/**
 * The git a helper with an explicit cwd runs: on Windows the absolute path
 * PATH gives, from entries outside cwd; the bare name elsewhere.
 *
 * Node's spawn of a bare `git` on Windows looks in the child's cwd before PATH
 * unless this process has `NoDefaultCurrentDirectoryInExePath` set, so a
 * `git.exe` committed at a project's root would run on `ndx start`
 * (listWorktrees) and every hench run (getCurrentHead). n-dx's entry points
 * set that variable (disableCwdCommandSearch); this keeps the helpers safe for
 * any other host. Only `.com` and `.exe` are tried, the extensions Node's
 * shell-less spawn can run. Throws when PATH has no git outside cwd, which
 * every caller already answers as "git failed".
 */
function gitBinary(cwd: string): string {
  if (process.platform !== "win32") return "git";
  const resolved = resolveCommandOnPath("git", { projectDir: cwd, extensions: [".com", ".exe"] });
  if (!resolved) throw new Error("git was not found on PATH outside the project");
  return resolved;
}

/**
 * Synchronous git helper — get the current HEAD commit hash.
 *
 * Returns undefined if git fails (e.g. not a git repo).
 */
export function getCurrentHead(cwd: string): string | undefined {
  try {
    return execFileSync(gitBinary(cwd), ["rev-parse", "HEAD"], {
      windowsHide: true,
      cwd,
      env: cwdGitEnv(),
      encoding: "utf-8",
      // Captured, not inherited — same reason as gitRevParsePath: asking a
      // directory that may not be a repository is a normal probe, and letting
      // git print `fatal: not a git repository` onto the user's terminal reads
      // as a failure when nothing failed.
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return undefined;
  }
}

/** Environment variables that change how git reads every pathspec. */
const PATHSPEC_MODE_VARS = ["GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS"] as const;

/**
 * `relPath` as a literal pathspec (`icase` with `ignoreCase`), and the
 * environment to run git in without {@link PATHSPEC_MODE_VARS}, which would
 * change how git reads it, or the repository-location variables.
 */
function literalPathspec(relPath: string, ignoreCase: boolean | undefined): { pathspec: string; env: NodeJS.ProcessEnv } {
  const pathspec = `:(literal${ignoreCase ? ",icase" : ""})${relPath}`;
  return { pathspec, env: cwdGitEnv(PATHSPEC_MODE_VARS) };
}

/** Why a git probe gave no answer: git's first stderr line, else the error's message. */
function gitFailureReason(err: { stderr?: string | Buffer; message?: string }): string {
  const stderrLine = String(err.stderr ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  return stderrLine ?? err.message ?? "git failed";
}

/** git's answer to "is this path in the index?", or why it gave none. */
export type GitTrackAnswer =
  /** `paths`: the index entries git matched, as git spells them (its case; a symlink itself, not a path through it). */
  | { state: "tracked"; paths: string[] }
  | { state: "untracked" }
  | { state: "unanswered"; reason: string };

/**
 * Synchronous git helper — is `relPath` (relative to `cwd`) in the git index?
 *
 * Tracked or untracked only when git answers: exit 0 is tracked, exit 1 is
 * git's own "not in the index". Every other outcome — no repository, git
 * missing, `detected dubious ownership`, a corrupt index, the timeout — is
 * unanswered, with git's first stderr line (else the spawn error) as the
 * reason, so the caller decides what it means and can say why.
 *
 * `ignoreCase` matches the path in any case (`:(icase)`): git compares a
 * pathspec by exact case even under `core.ignorecase`, so on a case-insensitive
 * filesystem a file committed as `.N-DX.local.json` would otherwise read as
 * untracked under the name n-dx opens. The path is always matched literally,
 * and git runs without the `GIT_*_PATHSPECS` variables: `GIT_LITERAL_PATHSPECS`
 * turns the magic off, so a committed file would read as untracked.
 */
export function gitTracksPath(cwd: string, relPath: string, options: { ignoreCase?: boolean } = {}): GitTrackAnswer {
  const { pathspec, env } = literalPathspec(relPath, options.ignoreCase);
  try {
    // -z: raw names, not git's octal quoting of non-ASCII paths.
    const out = execFileSync(gitBinary(cwd), ["ls-files", "-z", "--error-unmatch", "--", pathspec], {
      windowsHide: true,
      cwd,
      env,
      encoding: "utf-8",
      timeout: 5000,
      // See getCurrentHead — an untracked file or a non-repository is an
      // expected answer, so git's stderr is captured rather than printed.
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { state: "tracked", paths: out.split("\0").filter(Boolean) };
  } catch (err) {
    const e = err as { status?: number | null; stderr?: string | Buffer; message?: string };
    if (e.status === 1) return { state: "untracked" };
    return { state: "unanswered", reason: gitFailureReason(e) };
  }
}

/** git's answer to "is this path a gitlink (a submodule) in the index?", or why it gave none. */
export type GitlinkAnswer = { state: "answered"; gitlink: boolean } | { state: "unanswered"; reason: string };

/**
 * Synchronous git helper — is `relPath` (relative to `cwd`) a gitlink, an
 * index entry of mode 160000? git lists nothing inside a submodule, so
 * {@link gitTracksPath} reads a file the submodule ships as untracked; this
 * asks about the directory instead. Matched literally, `ignoreCase` as there.
 * Any git failure is unanswered, with git's first stderr line as the reason.
 */
export function gitlinkAt(cwd: string, relPath: string, options: { ignoreCase?: boolean } = {}): GitlinkAnswer {
  const { pathspec, env } = literalPathspec(relPath, options.ignoreCase);
  const same = (a: string) => (options.ignoreCase ? a.toLowerCase() === relPath.toLowerCase() : a === relPath);
  try {
    // -s: `<mode> <object> <stage>\t<path>`; -z: raw names, NUL-terminated.
    const out = execFileSync(gitBinary(cwd), ["ls-files", "-s", "-z", "--", pathspec], {
      windowsHide: true,
      cwd,
      env,
      encoding: "utf-8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const gitlink = out.split("\0").some((entry) => {
      const tab = entry.indexOf("\t");
      return tab > 0 && entry.startsWith("160000 ") && same(entry.slice(tab + 1));
    });
    return { state: "answered", gitlink };
  } catch (err) {
    return { state: "unanswered", reason: gitFailureReason(err as { stderr?: string | Buffer; message?: string }) };
  }
}

/** Is `dir`, or a directory above it, the top of a git work tree (has a `.git` entry)? */
export function insideGitWorkTree(dir: string): boolean {
  for (let d = resolvePath(dir); ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return true;
    if (dirname(d) === d) return false;
  }
}

/**
 * Synchronous git helper — get the current branch name.
 *
 * Returns undefined if git fails (e.g. not a git repo). Note that a detached
 * HEAD is *not* a failure: `rev-parse --abbrev-ref` reports the literal string
 * "HEAD", which callers that care about detachment must recognise themselves.
 */
export function getCurrentBranch(cwd: string): string | undefined {
  try {
    const branch = execFileSync(gitBinary(cwd), ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      env: cwdGitEnv(),
      encoding: "utf-8",
      windowsHide: true,
      // See getCurrentHead — the probe is expected to fail outside a repo, so
      // git's stderr is captured rather than printed.
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return branch || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Run `git rev-parse <flag>` and return its output as a resolved absolute path.
 *
 * Returns null when git fails — outside a repository, or when git is not
 * installed. Callers treat null as "no worktree here", which is the same
 * answer either way.
 *
 * `rev-parse` emits some paths relative to cwd (`--git-common-dir` reports a
 * bare `.git` in a main checkout), so the output is resolved against cwd
 * before being realpath'd. Realpath matters because the comparison these paths
 * exist for — is this still the worktree the run started in? — is a string
 * equality check, and one side reaching the worktree through a symlink (macOS
 * `/tmp` → `/private/tmp`, a symlinked project directory) would otherwise
 * produce a spurious mismatch.
 *
 * Shared by {@link getWorktreeRoot} and {@link getGitCommonDir}.
 */
function gitRevParsePath(cwd: string, flag: string): string | null {
  let output: string;
  try {
    output = execFileSync(gitBinary(cwd), ["rev-parse", flag], {
      windowsHide: true,
      cwd,
      env: cwdGitEnv(),
      encoding: "utf-8",
      // Capture stderr rather than inheriting it. Asking "is this a git
      // worktree?" about a directory that isn't one is a normal, expected
      // probe, and letting git print `fatal: not a git repository` onto the
      // user's terminal every time reads as a failure when nothing failed.
      // The message stays reachable on the thrown error for a caller that
      // wants it; the null return is what this function promises.
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
  if (!output) return null;

  return canonicalizeGitPath(isAbsolute(output) ? output : resolvePath(cwd, output));
}

/**
 * Realpath a path git reported, falling back to the path itself.
 *
 * `.native` rather than the JS implementation: on Windows only the OS call
 * expands an 8.3 short name (C:\Users\RUNNER~1\…) to its long form and
 * returns the canonical on-disk casing. Without it, the same directory
 * reached through a short path compares unequal to itself, which for the
 * commit gate means a spurious "the run started in worktree X, but git now
 * reports Y" refusal. Matches canonicalizePath in packages/core/web.js.
 *
 * git reported this path, so it existed a moment ago; a race or a permission
 * boundary on an intermediate segment is the only way realpath can fail. The
 * unresolved absolute path is still the correct answer, just without symlink
 * normalisation — better than discarding it.
 */
function canonicalizeGitPath(absolute: string): string {
  try {
    return realpathSync.native(absolute);
  } catch {
    return absolute;
  }
}

/**
 * Synchronous git helper — get the root of the worktree containing `cwd`.
 *
 * Returns the realpath-resolved absolute path, or null outside a git
 * repository. In a linked worktree (`git worktree add`) this is that
 * worktree's own root, not the main checkout's — which is the point: it
 * identifies *where* a run is executing.
 *
 * Note the null rather than the undefined its `getCurrentHead` /
 * `getCurrentBranch` siblings return. These two answer "which path", where
 * null states plainly that there is no such path; undefined reads as an
 * absent value.
 */
export function getWorktreeRoot(cwd: string): string | null {
  return gitRevParsePath(cwd, "--show-toplevel");
}

/**
 * Synchronous git helper — get the repository's common git directory.
 *
 * This is the *shared* `.git` directory: identical for the main checkout and
 * every linked worktree of the same repository, whereas `--git-dir` points at
 * the per-worktree `.git/worktrees/<name>` subdirectory. That makes it the
 * identity of the repository itself, so two worktrees of one repo can be told
 * apart from two unrelated clones.
 *
 * Returns the realpath-resolved absolute path, or null outside a git
 * repository.
 */
export function getGitCommonDir(cwd: string): string | null {
  return gitRevParsePath(cwd, "--git-common-dir");
}

/** One entry of `git worktree list`. */
export interface GitWorktree {
  /** Realpath-resolved absolute path of the worktree's root. */
  path: string;
  /**
   * Checked-out branch name (`main`, not `refs/heads/main`). null when HEAD
   * is detached or the entry is a bare repository.
   */
  branch: string | null;
  /** HEAD commit hash. null for a bare repository, which has no checkout. */
  head: string | null;
  /**
   * The main worktree — the one holding the shared `.git` directory. git
   * always lists it first; every other entry was created by `git worktree add`.
   */
  isMain: boolean;
  /** HEAD is not on a branch. */
  detached: boolean;
  /** A bare repository: registered, but with no working files to check out. */
  bare: boolean;
}

/** `git worktree list` is a metadata read; anything slower is a stuck git. */
const WORKTREE_LIST_TIMEOUT_MS = 5_000;

/**
 * Parse `git worktree list --porcelain`.
 *
 * Entries are `worktree <path>` followed by attribute lines (`HEAD <sha>`,
 * `branch refs/heads/<name>`, `detached`, `bare`) and separated by a blank
 * line. Attribute lines this parser does not know (`locked`, `prunable`) are
 * skipped rather than rejected, so a newer git adding one does not empty the
 * list. Paths are returned as printed; the caller canonicalizes.
 */
function parseWorktreeList(porcelain: string): Omit<GitWorktree, "isMain">[] {
  const entries: Omit<GitWorktree, "isMain">[] = [];
  let current: Omit<GitWorktree, "isMain"> | null = null;

  for (const rawLine of porcelain.split("\n")) {
    const line = rawLine.trimEnd();
    if (line.startsWith("worktree ")) {
      const path = line.slice("worktree ".length).trim();
      current = path ? { path, branch: null, head: null, detached: false, bare: false } : null;
      if (current) entries.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length).trim() || null;
    } else if (line.startsWith("branch ")) {
      const ref = line.slice("branch ".length).trim();
      current.branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
    } else if (line === "detached") {
      current.detached = true;
    } else if (line === "bare") {
      current.bare = true;
    }
  }

  return entries;
}

/**
 * Async git helper — every worktree of the repository containing `cwd`.
 *
 * The main checkout comes first (`isMain`), then the linked worktrees as
 * git lists them — by path in current versions, but only the main entry's
 * position is git's documented contract. Paths are realpath-resolved so they
 * compare equal to {@link getWorktreeRoot} for the same directory.
 *
 * Returns `[]` when git is not installed, `cwd` is not inside a repository,
 * or git does not answer within {@link WORKTREE_LIST_TIMEOUT_MS}. Those are
 * the same answer for a caller asking "which worktrees are there?", and
 * git's `fatal: not a git repository` stays captured rather than reaching
 * the user's terminal.
 *
 * Async, unlike its `getWorktreeRoot` sibling, because its callers are
 * request handlers and agent loops that must not block on a child process.
 * The sourcevision analyzer keeps its own synchronous copy for the same
 * reason in reverse — its scan is synchronous throughout.
 */
export async function listWorktrees(cwd: string): Promise<GitWorktree[]> {
  let git: string;
  try {
    git = gitBinary(cwd);
  } catch {
    return [];
  }
  const result = await exec(git, ["worktree", "list", "--porcelain"], {
    cwd,
    env: cwdGitEnv(),
    timeout: WORKTREE_LIST_TIMEOUT_MS,
  });
  if (!result.launched || result.error || result.exitCode !== 0) return [];

  return parseWorktreeList(result.stdout).map((entry, index) => ({
    ...entry,
    path: canonicalizeGitPath(entry.path),
    isMain: index === 0,
  }));
}

/**
 * Characters unsafe for filenames or confusing in branch-to-path mapping.
 * Covers path separators, shell metacharacters, Windows-illegal chars,
 * and git reflog/caret notation.
 */
const UNSAFE_BRANCH_CHARS = /[/\\:*?"<>|@{}\s~^]/g;

/**
 * Sanitize a git branch name for use in filenames.
 *
 * - Replaces slashes, special characters, and whitespace with hyphens
 * - Collapses consecutive hyphens
 * - Trims leading/trailing hyphens
 * - Lowercases for consistency
 *
 * Dots are preserved (common in release branches like `release/v1.2.3`).
 */
export function sanitizeBranchName(branch: string): string {
  return branch
    .replace(UNSAFE_BRANCH_CHARS, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

/**
 * Resolve the first PATH match for `name` to its absolute path.
 *
 * Uses `where` (win32) or `which` (unix). Returns null when not found.
 * Private helper shared by {@link isExecutableOnPath} and {@link diagnoseCliInvocation}.
 */
function resolveExecutablePath(name: string): string | null {
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const output = execFileSync(cmd, [name], { windowsHide: true, stdio: "pipe", encoding: "utf-8" }) as string;
    const first = output.split(/\r?\n/).find((l) => l.trim().length > 0);
    return first?.trim() ?? null;
  } catch {
    return null;
  }
}

/**
 * Synchronous helper — check whether an executable is on PATH.
 *
 * Uses `which` to locate the binary. Returns true if found, false otherwise.
 */
export function isExecutableOnPath(name: string): boolean {
  return resolveExecutablePath(name) !== null;
}

// ---------------------------------------------------------------------------
// CLI invocation diagnosis (GH #68)
// ---------------------------------------------------------------------------

/**
 * Phrases that Windows cmd.exe (and Node) emit when a spawned binary is
 * missing. Matched only in conjunction with the spawned binary name — see
 * {@link isCliNotFoundError} — so a generic Windows error the CLI surfaces
 * from its OWN work is not misread as a missing-CLI failure.
 *
 * Single source of truth: previously duplicated verbatim in cli-provider.ts
 * and codex-cli-provider.ts.
 */
const NOT_FOUND_PHRASES =
  /is not recognized as an internal or external command|cannot find the path|the system cannot find the file specified/i;

/**
 * Decide whether stderr from a non-zero CLI exit indicates the binary itself
 * was not found — as opposed to a generic error the CLI printed while doing
 * its own work.
 *
 * On win32 a missing vendor CLI never raises ENOENT: {@link spawnCli} launches
 * `cmd.exe`, which spawns fine and then exits non-zero with
 * `'<binary>' is not recognized as an internal or external command` on stderr.
 * This helper detects that at the close/non-zero-exit path.
 *
 * The match is ANCHORED to the spawned binary: a not-found phrase alone is not
 * enough — the binary's full path or basename must also appear in the stderr.
 * This prevents a legitimate run whose stderr echoes a generic Windows error
 * from its own subcommand (e.g. "The system cannot find the file specified")
 * from being misclassified as a missing CLI.
 *
 * @param stderr Raw stderr text from the failed invocation.
 * @param binary Binary name or path passed to {@link spawnCli}.
 */
export function isCliNotFoundError(stderr: string, binary: string): boolean {
  if (!stderr || !NOT_FOUND_PHRASES.test(stderr)) return false;
  if (binary && stderr.includes(binary)) return true;
  const base = binary.replace(/^.*[\\/]/, "");
  return base.length > 0 && base !== binary && stderr.includes(base);
}

/** Result from {@link diagnoseCliInvocation}. */
export interface CliInvocationDiagnosis {
  /** Whether the binary was found on PATH. */
  onPath: boolean;
  /** Resolved absolute path if found; null if not on PATH. */
  resolvedPath: string | null;
  /** Actionable message with likely cause and fix hint. */
  message: string;
}

/**
 * Diagnose why a CLI binary may have failed to spawn.
 *
 * Distinguishes three failure modes:
 * - **Configured absolute path** — checked with `existsSync` (NOT `where`,
 *   which errors on absolute paths): exists → the file is present but failed
 *   to run; missing → the configured path does not exist.
 * - **On PATH** — binary resolves but the invocation still failed (non-zero
 *   exit, PATH/env mismatch, or a broken `.cmd` shim).
 * - **Not found** — binary is absent from PATH entirely.
 *
 * Callable independently of a spawn attempt — safe for preflight checks
 * (e.g. the future #42 init/doctor flow).
 *
 * @param binary    Binary name or path to check (e.g. `"claude"`, `"codex"`)
 * @param configKey Config key for the fix hint (e.g. `"llm.claude.cli_path"`)
 */
export function diagnoseCliInvocation(
  binary: string,
  configKey?: string,
): CliInvocationDiagnosis {
  // Absolute configured path: `where` errors ('Invalid pattern') on absolute
  // paths, so resolveExecutablePath would misreport it as "not on PATH" and
  // build a garbled '/path/to/C:\...' hint. Check the filesystem directly.
  if (isAbsolute(binary)) {
    if (existsSync(binary)) {
      const fixHint = configKey
        ? `Verify \`n-dx config ${configKey}\` points at a valid executable or .cmd shim.`
        : "Verify the path points at a valid executable or .cmd shim.";
      return {
        onPath: true,
        resolvedPath: binary,
        message:
          `'${binary}' exists but could not be run — it may not be a valid executable ` +
          `or shim (wrong architecture, corrupt, or missing execute permission). ${fixHint}`,
      };
    }
    const fixHint = configKey ? ` — check \`n-dx config ${configKey}\`.` : ".";
    return {
      onPath: false,
      resolvedPath: null,
      message: `configured path does not exist: ${binary}${fixHint}`,
    };
  }

  const resolvedPath = resolveExecutablePath(binary);

  if (resolvedPath !== null) {
    const fixHint = configKey
      ? `Set \`n-dx config ${configKey} <path>\` to the full resolved path.`
      : "Pass the full resolved path explicitly.";
    return {
      onPath: true,
      resolvedPath,
      message:
        `'${binary}' resolves to '${resolvedPath}' on PATH but the invocation failed. ` +
        `Likely causes: the binary exited non-zero, a PATH/environment mismatch between ` +
        `this process and the resolved binary, or a broken .cmd shim. ${fixHint}`,
    };
  }

  const fixHint = configKey
    ? `Install '${binary}' or set \`n-dx config ${configKey} /path/to/${binary}\`.`
    : `Install '${binary}' or provide the full path explicitly.`;
  return {
    onPath: false,
    resolvedPath: null,
    message: `'${binary}' not found on PATH. ${fixHint}`,
  };
}

/**
 * Decide whether a non-zero CLI exit represents a missing/uninvocable CLI, and
 * if so return an actionable diagnosis message with the raw stderr preserved.
 * Returns `null` when the failure is NOT a not-found — the caller should then
 * fall through to its normal stderr classification.
 *
 * Combines two signals to avoid both false negatives and false positives:
 * - A not-found PHRASE must be present in stderr (fast pre-check — a normal
 *   transient exit like "exited with code 1" never triggers the reality check).
 * - Then the binary must either be NAMED in the phrase ({@link isCliNotFoundError},
 *   anchored) OR be provably uninvocable via {@link diagnoseCliInvocation}
 *   (absolute path missing / bare name not on PATH). This catches the win32
 *   case where cmd.exe reports a generic "The system cannot find the path
 *   specified." (no binary name) for a genuinely missing binary, while NOT
 *   misclassifying a generic Windows error the CLI printed from its OWN work on
 *   a binary that does exist.
 *
 * The raw stderr is always appended so no original detail is dropped.
 *
 * @param stderr    Raw stderr (or synthesized detail) from the failed exit.
 * @param binary    Binary name or path passed to {@link spawnCli}.
 * @param configKey Config key for the fix hint (e.g. `"llm.claude.cli_path"`).
 */
export function diagnoseCliNotFound(
  stderr: string,
  binary: string,
  configKey?: string,
): string | null {
  if (!stderr || !NOT_FOUND_PHRASES.test(stderr)) return null;
  const diagnosis = diagnoseCliInvocation(binary, configKey);
  const uninvocable = diagnosis.resolvedPath === null && !diagnosis.onPath;
  if (isCliNotFoundError(stderr, binary) || uninvocable) {
    return `${diagnosis.message}\n${stderr}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Spawn-and-delegate
// ---------------------------------------------------------------------------

/** Grace period before escalating SIGTERM → SIGKILL on timeout. */
const KILL_ESCALATION_MS = 5_000;

/** Options for {@link spawnTool}. */
export interface SpawnToolOptions {
  /** Working directory for the child process. */
  cwd?: string;
  /** Environment variables. Defaults to inheriting parent env. */
  env?: NodeJS.ProcessEnv;
  /**
   * How to wire stdio.
   *
   * - `"inherit"` — child shares the parent's stdin/stdout/stderr (default).
   * - `"pipe"` — capture stdout and stderr; return them in the result.
   */
  stdio?: "inherit" | "pipe";
  /** Managed children only: keep a stdin pipe open as a parent-lifetime channel. */
  keepStdinOpen?: boolean;
  /**
   * {@link spawnManaged} only: the child watches this process and, when it is
   * gone, terminates its own tree (`watchParentProcess`). Sets `NDX_PARENT_PID`,
   * gives a node child an IPC channel whose close is the death signal a reused
   * or unreaped pid cannot hide, marked as this process's own with
   * `NDX_PARENT_CHANNEL` (never set without the channel; the child removes both
   * variables on read, so its own children cannot inherit them), and, on
   * Windows, spawns the child outside libuv's job object so it lives to act on
   * it. Pass it only for a child that installs the watch — an `ndx` or
   * `sourcevision` CLI — since any other detached child would simply outlive
   * this process on Windows.
   */
  parentWatch?: boolean;
  /**
   * When true, spawn the process detached and un-ref it so the parent
   * can exit without waiting. Implies `stdio: "ignore"` (overrides
   * the `stdio` option) unless `detachedLogFile` is set. Returns
   * immediately with `exitCode: 0` and the child's `pid`.
   */
  detached?: boolean;
  /**
   * Detached mode only: append the child's stdout and stderr to this file
   * instead of discarding them, so a background job (e.g. sourcevision's
   * narrator) leaves a readable log behind. The parent opens the file and
   * closes its own descriptor once the child holds it.
   */
  detachedLogFile?: string;
  /**
   * Timeout in milliseconds. When elapsed, the child is killed (SIGTERM,
   * then SIGKILL after 5 s) and the result resolves with `exitCode: null`.
   *
   * 0 or undefined = no timeout (wait indefinitely).
   */
  timeout?: number;
  /**
   * Windows-only: suppress the console window Windows would otherwise create
   * for a console-subsystem child. Defaults to true, because a visible window
   * per spawn means a test suite or an agent run flashes hundreds of consoles
   * across the screen and steals keyboard focus while it does. Pass false only
   * for a child a person is meant to see. Ignored on non-Windows platforms.
   */
  windowsHide?: boolean;
  /**
   * Called with each stdout chunk as it arrives. Fires only when `stdio`
   * is `"pipe"`. Lets a long-running child stream progress to the caller —
   * e.g. the web dashboard surfacing live phase output while a job runs —
   * while the result still carries the full accumulated text on exit.
   */
  onStdout?: (chunk: string) => void;
  /**
   * {@link spawnManaged} only: append the child's stdout and stderr to this
   * file instead of inheriting or buffering them, so a long-lived child (an
   * extension sidecar) leaves a readable log without the parent holding its
   * whole output in memory. Overrides `stdio`.
   */
  logFile?: string;
}

/** Result from {@link spawnTool}. */
export interface SpawnToolResult {
  exitCode: number | null;
  /** The child's pid; set in detached mode, where the caller may want to record it. */
  pid?: number;
  /** Populated only when `stdio: "pipe"`. */
  stdout: string;
  /** Populated only when `stdio: "pipe"`. */
  stderr: string;
}

/**
 * Handle returned by {@link spawnManaged}.
 *
 * Unlike {@link spawnTool} (which returns a bare `Promise`), this gives
 * callers a reference to the underlying process so they can send signals
 * (e.g. `handle.kill("SIGINT")`) while still awaiting the completion
 * promise.
 */
export interface ManagedChild {
  /** Resolves when the child exits. */
  readonly done: Promise<SpawnToolResult>;
  /** Send a signal to the child process. Returns `true` if the signal was sent. */
  kill(signal?: NodeJS.Signals): boolean;
  /** The child's PID (undefined if the process failed to spawn). */
  readonly pid: number | undefined;
}

/**
 * Spawn a Node script (or other executable) as a child process.
 *
 * Covers the **spawn-and-delegate** pattern used by orchestration and
 * delegation code: start a tool, optionally inherit stdio, wait for it
 * to finish.
 *
 * Unlike {@link exec}, this uses `spawn` (not `execFile`) so it supports
 * long-running processes without buffer limits when stdio is inherited.
 *
 * @param cmd  The executable to run (e.g. `process.execPath` for Node).
 * @param args Command-line arguments.
 * @param opts Options controlling cwd, env, and stdio wiring.
 */
export function spawnTool(
  cmd: string,
  args: string[],
  opts: SpawnToolOptions = {},
): Promise<SpawnToolResult> {
  const { cwd, env, detached = false } = opts;

  // Detached mode: fire and forget, optionally leaving a log behind.
  if (detached) {
    const logFd = opts.detachedLogFile ? openSync(opts.detachedLogFile, "a") : undefined;
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: logFd === undefined ? "ignore" : ["ignore", logFd, logFd],
      detached: true,
      windowsHide: opts.windowsHide ?? true,
    });
    if (logFd !== undefined) closeSync(logFd);
    child.unref();
    return Promise.resolve({
      exitCode: 0,
      pid: child.pid,
      stdout: "",
      stderr: "",
    });
  }

  const stdio = opts.stdio ?? "inherit";

  let child: ChildProcess;
  try {
    child = spawn(cmd, args, {
      cwd,
      env,
      stdio: stdio === "pipe" ? ["ignore", "pipe", "pipe"] : "inherit",
      windowsHide: opts.windowsHide ?? true,
    });
  } catch (err) {
    // A synchronous spawn failure rejects; it never throws past the promise.
    return Promise.reject(err);
  }
  // A child killed by a signal has no exit code; spawnTool reports it as 1.
  return settleChild(child, stdio === "pipe", opts, 1);
}

/**
 * Wait for a spawned child and settle with its {@link SpawnToolResult}.
 *
 * Shared by {@link spawnTool} and {@link spawnManaged}. With `pipe`, stdout
 * and stderr are accumulated (each stdout chunk also goes to
 * `opts.onStdout`). A spawn `error` settles with exit code 1; `close`
 * settles with the child's code, or `signalExitCode` when a signal ended it.
 * A positive `opts.timeout` settles with `exitCode: null` and sends SIGTERM,
 * then SIGKILL after {@link KILL_ESCALATION_MS}.
 */
function settleChild(
  child: ChildProcess,
  pipe: boolean,
  opts: SpawnToolOptions,
  signalExitCode: number | null,
): Promise<SpawnToolResult> {
  const { timeout } = opts;
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (exitCode: number | null) => {
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (settled) return;
      settled = true;
      resolve({ exitCode, stdout, stderr });
    };

    if (timeout && timeout > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        child.kill("SIGTERM");
        // Escalate to SIGKILL after grace period if still alive
        killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_ESCALATION_MS);
        // Resolve immediately — caller sees timeout (exitCode: null).
        // Keep the close/error handlers active so they can clear the
        // escalation timer if the child exits before SIGKILL is needed.
        if (!settled) {
          settled = true;
          resolve({ exitCode: null, stdout, stderr });
        }
      }, timeout);
    }

    if (pipe) {
      child.stdout!.on("data", (chunk: Buffer) => {
        const text = chunk.toString();
        stdout += text;
        opts.onStdout?.(text);
      });
      child.stderr!.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
    }

    child.on("error", () => {
      finish(1);
    });

    child.on("close", (code) => {
      finish(code ?? signalExitCode);
    });
  });
}

/**
 * Spawn a long-running child process and return a managed handle.
 *
 * Like {@link spawnTool}, but returns a {@link ManagedChild} handle that
 * exposes both a completion promise (`done`) **and** the ability to send
 * signals to the child (via `kill()`).  This is the correct abstraction
 * when the caller needs to cancel or pause the child — e.g. the web
 * dashboard pausing a hench execution.
 *
 * Never use raw `spawn` from `node:child_process` for this pattern.
 *
 * @param cmd  The executable to run.
 * @param args Command-line arguments.
 * @param opts Options controlling cwd, env, and stdio wiring.
 */
export function spawnManaged(
  cmd: string,
  args: string[],
  opts: SpawnToolOptions = {},
): ManagedChild {
  const { cwd, env } = opts;
  const logFd = opts.logFile ? openSync(opts.logFile, "a") : undefined;
  // A log file replaces both stdio modes, so nothing is buffered either.
  const stdio = logFd === undefined ? opts.stdio ?? "inherit" : "inherit";

  const watch = opts.parentWatch === true;
  // The watch acts only when this process is the child's real parent, so a
  // bare `node` must not resolve through PATH to a version-manager shim (scoop,
  // Volta, Chocolatey), which would sit in between: the watch would ignore the
  // pid, and on Windows the detached shim and its tree would outlive this
  // process entirely. Run this process's own node instead.
  const command = watch && cmd === "node" ? process.execPath : cmd;
  // A node child gets an IPC channel as well: its watch takes the channel
  // closing as this process's death, which a recycled pid cannot hide (see
  // parent-watch.ts). Any other program would ignore the channel, so it is
  // offered to node only, and the child unrefs its end.
  const ipc = watch && command === process.execPath;
  const streams: StdioOptions =
    logFd !== undefined
      ? [opts.keepStdinOpen ? "pipe" : "ignore", logFd, logFd]
      : stdio === "pipe"
        ? ["ignore", "pipe", "pipe"]
        : ipc ? ["inherit", "inherit", "inherit"] : "inherit";
  const self = String(process.pid);
  let child: ChildProcess;
  try {
    child = spawn(command, args, {
      cwd,
      env: watch
        ? { ...(env ?? process.env), [PARENT_PID_ENV]: self, ...(ipc ? { [PARENT_CHANNEL_ENV]: self } : {}) }
        : env,
      ...(watch ? parentWatchSpawnOptions() : {}),
      stdio: ipc && Array.isArray(streams) ? [...streams, "ipc"] : streams,
      windowsHide: opts.windowsHide ?? true,
    });
  } finally {
    // The child holds its own copy of the descriptor once spawned.
    if (logFd !== undefined) closeSync(logFd);
  }
  // Nothing is sent over the channel; it must not keep this process alive.
  if (ipc) (child.channel as { unref?: () => void } | null | undefined)?.unref?.();

  // A child killed by a signal has no exit code; spawnManaged reports null.
  const done = settleChild(child, stdio === "pipe", opts, null);

  const handle: ManagedChild = {
    done,
    kill(signal?: NodeJS.Signals): boolean {
      try {
        return child.kill(signal);
      } catch {
        return false;
      }
    },
    get pid() {
      return child.pid;
    },
  };
  managedProcesses.set(handle, child);
  return handle;
}

/** The process behind each {@link spawnManaged} handle, for {@link terminateManagedTree}. */
const managedProcesses = new WeakMap<ManagedChild, ChildProcess>();

// ---------------------------------------------------------------------------
// Graceful termination with force-kill fallback
// ---------------------------------------------------------------------------

/** Grace period before escalating SIGTERM → SIGKILL during graceful shutdown. */
const SHUTDOWN_KILL_ESCALATION_MS = 1_000;

/**
 * Gracefully terminate a managed child process, escalating to SIGKILL if needed.
 *
 * 1. Sends `SIGTERM` to the child.
 * 2. Waits up to `gracePeriodMs` for the child to exit naturally.
 * 3. If the child is still alive after the grace period, sends `SIGKILL`.
 * 4. Waits up to {@link SHUTDOWN_KILL_ESCALATION_MS} for SIGKILL to take effect.
 *
 * Resolves once the child has exited or all signals have been delivered.
 * Never rejects — errors during kill are silently swallowed.
 *
 * @param handle       Managed child handle returned by {@link spawnManaged}.
 * @param gracePeriodMs  How long to wait for graceful exit before SIGKILL.
 *                       Defaults to 5 seconds.
 */
export async function killWithFallback(
  handle: ManagedChild,
  gracePeriodMs: number = 5_000,
): Promise<void> {
  if (handle.pid === undefined) return;

  // Send graceful signal — catch in case the process has already exited and
  // the underlying `child.kill()` throws ESRCH.
  try {
    handle.kill("SIGTERM");
  } catch {
    return; // already gone
  }

  const waitForExit = async (timeoutMs: number): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        handle.done.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  if (!(await waitForExit(gracePeriodMs))) {
    // Force-kill the unresponsive process
    try {
      handle.kill("SIGKILL");
    } catch {
      // Ignore — process may have exited between the timeout check and the kill
    }
    // Give SIGKILL a moment to take effect before returning
    await waitForExit(SHUTDOWN_KILL_ESCALATION_MS);
  }
}

/**
 * Terminate a managed child and everything beneath it ({@link terminateProcessTree}).
 *
 * {@link killWithFallback} signals the child alone. On Windows that signal is
 * TerminateProcess, so the child's own cleanup never runs, and whatever it
 * started through a shell or a `.cmd` shim is left running. Shutdown paths that
 * must leave nothing behind use this instead. A handle this module did not
 * spawn (a test double) falls back to {@link killWithFallback}. Never rejects.
 */
export async function terminateManagedTree(
  handle: ManagedChild,
  gracePeriodMs: number = 5_000,
): Promise<void> {
  const child = managedProcesses.get(handle);
  if (!child) return killWithFallback(handle, gracePeriodMs);
  await terminateProcessTree(child, { forceKillTimeoutMs: gracePeriodMs }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Concurrent process limiting
// ---------------------------------------------------------------------------

/**
 * Error thrown when a {@link ProcessPool} rejects a spawn because the
 * concurrency limit has been reached.
 */
export class ProcessLimitError extends Error {
  constructor(limit: number) {
    super(`Concurrent process limit reached (max ${limit})`);
    this.name = "ProcessLimitError";
  }
}

/**
 * Bounded pool that limits how many child processes can run concurrently.
 *
 * Wraps {@link spawnTool} and {@link spawnManaged} so callers keep their
 * familiar API while the pool enforces a ceiling on parallel processes.
 * When the limit is reached, new spawns are rejected immediately with a
 * {@link ProcessLimitError} (fail-fast, no queuing — an autonomous agent
 * should not silently block).
 *
 * @example
 * ```ts
 * const pool = new ProcessPool(4);
 *
 * // Each spawn counts against the limit and auto-releases on exit.
 * const result = await pool.spawn("node", ["script.js"], { cwd: "/tmp" });
 *
 * // For managed processes, the handle still exposes kill/pid/done.
 * const handle = pool.spawnManaged("node", ["server.js"], { stdio: "pipe" });
 * // ... handle.kill("SIGTERM") when done
 * ```
 */
export class ProcessPool {
  private readonly _limit: number;
  private _active = 0;

  constructor(limit: number) {
    if (limit < 1) throw new RangeError("ProcessPool limit must be ≥ 1");
    this._limit = limit;
  }

  /** Maximum concurrent processes allowed. */
  get limit(): number {
    return this._limit;
  }

  /** Number of processes currently tracked by the pool. */
  get active(): number {
    return this._active;
  }

  /**
   * Spawn a child process through the pool.
   *
   * Same signature as {@link spawnTool}. Throws {@link ProcessLimitError}
   * if the pool is full.
   */
  spawn(
    cmd: string,
    args: string[],
    opts: SpawnToolOptions = {},
  ): Promise<SpawnToolResult> {
    if (this._active >= this._limit) {
      throw new ProcessLimitError(this._limit);
    }
    this._active++;
    return spawnTool(cmd, args, opts).finally(() => {
      this._active--;
    });
  }

  /**
   * Spawn a managed child process through the pool.
   *
   * Same signature as {@link spawnManaged}. Throws {@link ProcessLimitError}
   * if the pool is full. The slot is released when the child exits.
   */
  spawnManaged(
    cmd: string,
    args: string[],
    opts: SpawnToolOptions = {},
  ): ManagedChild {
    if (this._active >= this._limit) {
      throw new ProcessLimitError(this._limit);
    }
    this._active++;
    const handle = spawnManaged(cmd, args, opts);

    // Release slot on completion (regardless of outcome)
    handle.done.then(
      () => { this._active--; },
      () => { this._active--; },
    );

    return handle;
  }
}

// ---------------------------------------------------------------------------
// Windows-safe CLI spawn (GH #37 / #68 / #69)
// ---------------------------------------------------------------------------

/** Options for {@link spawnCli}. */
export interface SpawnCliOptions {
  /** Working directory for the child process. */
  cwd?: string;
  /** Environment variables. Defaults to inheriting parent env. */
  env?: NodeJS.ProcessEnv;
  /** stdio wiring passed through to spawn. */
  stdio?: StdioOptions;
  /**
   * Windows only: start the vendor CLI without a console window. Defaults to
   * true. The CLI runs under a hidden `ndx work` or a detached `sv narrate`
   * far more often than under an operator's terminal, and a visible console
   * for the whole run is the symptom that keeps coming back; a caller that
   * runs the CLI interactively in the operator's own console passes
   * `!process.stdout.isTTY`.
   */
  windowsHide?: boolean;
  /**
   * Windows only, on by default: run a bare `cliBinary` from PATH, never from
   * `cwd`. cmd.exe looks in the current directory before PATH, so a
   * `claude.exe` committed at the project root would otherwise be what runs.
   * The name is resolved by {@link resolveCommandOnPath} (absolute PATH
   * entries outside `cwd`); when nothing resolves, cmd.exe searches only those
   * entries and not `cwd`, so the command fails as not found. The child runs
   * with `NoDefaultCurrentDirectoryInExePath` set either way.
   *
   * Pass `false` only for a command the project itself supplies, which may
   * live in a PATH entry inside it (its `node_modules/.bin`) — n-dx's own
   * `rex` installed as a dev dependency, say. Vendor CLIs and global tools
   * keep the default.
   */
  searchPathOnly?: boolean;
  /**
   * @internal Override platform detection — for unit tests only.
   * Production callers must never pass this.
   */
  _platform?: NodeJS.Platform;
}

/**
 * Quote a single token for use in a Windows cmd.exe verbatim command line.
 *
 * TWIN: this logic is intentionally duplicated in `packages/core/win-spawn.js`
 * (`quoteWindowsToken` / `buildWindowsCliCommandLine`) because the orchestration
 * tier must not import @n-dx/llm-client (spawn-only rule). `config.js` re-exports
 * from win-spawn.js, so win-spawn.js — not config.js — is the file to edit.
 * Any change here MUST be mirrored there — the cross-package parity test
 * `tests/unit/windows-quoting-parity.test.js` fails if the two diverge.
 *
 * Keeping the twin was a deliberate, recorded decision rather than an oversight;
 * the reasoning (and what would justify revisiting it) lives in that test's
 * docblock.
 *
 * Rules:
 * - EVERY token is quoted unconditionally. Always-quoting is safe under
 *   `cmd.exe /d /s /c` with the outer-quote wrapper: cmd does not treat
 *   `& | < > ( ) ^ !` specially inside double quotes, and the target CRT
 *   strips the quotes (`"--print"` re-tokenizes back to `--print` through a
 *   `.cmd` shim's `%*`). This closes the gap where a token holding cmd.exe
 *   metacharacters but no space/quote (e.g. `C:\Users\Tom&Jerry\out`) passed
 *   through unquoted and split the command at `&`.
 * - Embedded double quotes are doubled (`"` → `""`, cmd DQUOTE semantics).
 * - Microsoft ArgvQuote / cross-spawn backslash rule: any run of backslashes
 *   immediately preceding a double quote — an embedded (now-doubled) quote OR
 *   the appended closing quote — is doubled, so CommandLineToArgvW/CRT parsing
 *   does not consume the backslashes as quote escapes. Without this, a spaced
 *   path ending in a backslash would merge with the following argument.
 * - An empty token becomes a quoted empty string (`""`) so it survives as a
 *   distinct positional arg instead of collapsing during the join.
 *
 * LIMITATION: `%VAR%` expansion is performed by cmd.exe and is NOT prevented
 * by quoting — cmd expands `%VAR%` inside double quotes. A token containing
 * `%NAME%` will be substituted with the environment value (or left as-is if
 * unset) before the target binary sees it. This cannot be fixed at the
 * quoting layer; callers must avoid passing untrusted `%...%` sequences.
 *
 * Pure function — safe to call on any platform.
 * Used by {@link buildWindowsCliCommandLine} and its tests run everywhere.
 */
export function quoteWindowsToken(token: string): string {
  let result = '"';
  let i = 0;
  const n = token.length;
  while (i < n) {
    let slashes = 0;
    while (i < n && token[i] === "\\") {
      slashes++;
      i++;
    }
    if (i === n) {
      // Trailing backslashes precede the appended closing quote — double them.
      result += "\\".repeat(slashes * 2);
    } else if (token[i] === '"') {
      // Backslashes precede an embedded quote — double them, then double the quote.
      result += "\\".repeat(slashes * 2) + '""';
      i++;
    } else {
      // Backslashes not adjacent to a quote are literal.
      result += "\\".repeat(slashes) + token[i];
      i++;
    }
  }
  return result + '"';
}

/**
 * A binary token that is a plain bare command name — letters, digits, and the
 * safe punctuation that appears in real CLI names (`.`, `-`, `_`, `+`). No
 * spaces, quotes, path separators, or cmd.exe metacharacters, so it needs no
 * quoting to survive tokenization.
 *
 * TWIN: mirrored in `packages/core/win-spawn.js`.
 */
const WINDOWS_BARE_BINARY_RE = /^[A-Za-z0-9_.+-]+$/;

/**
 * Build a Windows cmd.exe verbatim command line from a binary path and args.
 *
 * TWIN: mirrored in `packages/core/win-spawn.js`; see quoteWindowsToken above.
 *
 * Pure function — safe to call on any platform; its tests run on every CI.
 * Every ARGUMENT is quoted unconditionally by {@link quoteWindowsToken}.
 *
 * The BINARY is quoted only when it needs it (spaces, quotes, path separators,
 * metacharacters). A bare command name is emitted UNQUOTED, because quoting the
 * command name suppresses cmd.exe's PATHEXT resolution: cmd then looks for an
 * exact filename match on PATH instead of trying `.CMD`/`.EXE`/… in turn. When
 * a PATH directory holds an extensionless file beside its shim — exactly what
 * pnpm/npm global installs produce (`pnpm` + `pnpm.CMD`, `claude` + `claude.CMD`)
 * — the quoted form finds the extensionless POSIX script, fails CreateProcess,
 * and exits 1 with `The system cannot find the path specified.`
 *
 *   `cmd /d /s /c ""pnpm" "--version""`  →  exit 1, path-not-found
 *   `cmd /d /s /c "pnpm "--version""`    →  exit 0, resolves pnpm.CMD
 *
 * Quoted paths keep their quotes and still resolve (verified for both
 * `C:\...\pnpm` and `C:\...\pnpm.CMD`), so spaced-path handling (#68) is
 * unaffected.
 *
 * LIMITATION: an unquoted bare name that collides with a cmd.exe INTERNAL
 * command (`echo`, `dir`, `set`, `start`, …) resolves to the builtin rather than
 * to a file on PATH. No vendor CLI this helper spawns (`claude`, `codex`,
 * `pnpm`, `node`, `git`, `gemini`) collides; pass an absolute path if one ever
 * does.
 */
export function buildWindowsCliCommandLine(binary: string, args: string[]): string {
  const head = WINDOWS_BARE_BINARY_RE.test(binary) ? binary : quoteWindowsToken(binary);
  return [head, ...args.map(quoteWindowsToken)].join(" ");
}

/**
 * A cmd.exe variable reference: `%NAME%`, or `%NAME:~start,len%` and
 * `%NAME:old=new%` with a modifier after the first `:`. The name is what
 * precedes that colon; a modifier never changes which variable is read.
 * TWIN: packages/core/win-spawn.js.
 */
const WINDOWS_VAR_REF = /%([^%\r\n]+)%/g;

/**
 * Names cmd.exe computes on the spot rather than reads from the environment,
 * so no `env` lists them and an environment lookup alone never refuses them.
 * Lower-case here; the lookup is case-insensitive, as cmd.exe's is.
 * `%CMDCMDLINE%` is the dangerous one: its last character is the closing
 * quote of the command line cmd.exe is running, so `%CMDCMDLINE:~-1%`
 * smuggles a `"` past quoting and ends the argument. `%__APPDIR__%` and
 * `%__CD__%` end in a backslash, which escapes the closing quote instead.
 * TWIN: packages/core/win-spawn.js.
 */
const CMD_DYNAMIC_VARIABLES = new Set([
  "cd",
  "date",
  "time",
  "random",
  "errorlevel",
  "cmdextversion",
  "cmdcmdline",
  "highestnumanodenumber",
  // Undocumented pseudo-variables: the cmd.exe binary's directory and the
  // current directory with a trailing backslash. Neither is listed by `set`.
  "__appdir__",
  "__cd__",
]);

/** Windows environment names are case-insensitive; `process.env` is not. */
function envHasName(env: NodeJS.ProcessEnv, name: string): boolean {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === wanted) return env[key] !== undefined;
  }
  return false;
}

/**
 * True when cmd.exe would rewrite the `%…%` reference whose inside is
 * `reference`; false when it would leave it literal. The name is read up to
 * the first `:`, so a modifier cannot hide it. A name starting with `=` is one
 * of cmd.exe's hidden per-drive (`%=C:%`) or exit-code (`%=ExitCode%`)
 * variables, resolvable without being in `env`.
 * TWIN: packages/core/win-spawn.js.
 */
function cmdWouldExpand(env: NodeJS.ProcessEnv, reference: string): boolean {
  const name = reference.split(":")[0]!;
  if (name === "") return false;
  return name.startsWith("=") || CMD_DYNAMIC_VARIABLES.has(name.toLowerCase()) || envHasName(env, name);
}

/**
 * Refuse a command line whose tokens cmd.exe would rewrite before running it.
 *
 * `quoteWindowsToken` neutralises every cmd.exe metacharacter except one:
 * `%VAR%` is expanded *inside* double quotes, and the substituted text is then
 * parsed as part of the command line. A value holding a double quote therefore
 * closes the argument early and an `&` after it starts a second command —
 * demonstrated with `model%INJECT%` against `INJECT=x" & <command> & echo `,
 * which ran `<command>`. No quoting closes this: cmd.exe offers no escape for
 * `%` outside a batch file, which is why {@link quoteWindowsToken} documents it
 * as a caller contract rather than handling it.
 *
 * Enforcing the contract here is what turns it from a comment into a guarantee.
 * The check is deliberately narrow — cmd.exe only expands a name it can
 * resolve, leaving anything else literal, so a path that merely contains `%`
 * (`C:\100%cool\bin`) still spawns. Resolvable means: in `env`, one of cmd.exe's
 * own dynamic variables, or a hidden `=`-prefixed one — and the name is read
 * up to the first `:`, because `%CMDCMDLINE:~-1%` is still CMDCMDLINE. A line
 * break is refused as well: cmd.exe reads a command line only up to the first
 * one and silently drops the rest, so the child would run a different command
 * from the one asked for.
 *
 * TWIN: packages/core/win-spawn.js (the orchestration tier must not import this
 * package); `tests/unit/windows-quoting-parity.test.js` holds the two equal.
 */
export function assertNoWindowsEnvExpansion(tokens: readonly string[], env: NodeJS.ProcessEnv): void {
  for (const token of tokens) {
    if (/[\r\n]/.test(token)) {
      throw new Error(
        `Refusing to spawn: ${JSON.stringify(token)} contains a line break. cmd.exe reads a command line ` +
          `only up to the first line break, so the rest of this command would be silently dropped.`,
      );
    }
    for (const match of token.matchAll(WINDOWS_VAR_REF)) {
      const reference = match[1]!;
      if (!cmdWouldExpand(env, reference)) continue;
      throw new Error(
        `Refusing to spawn: ${JSON.stringify(token)} contains %${reference}%, which cmd.exe would expand ` +
          `into the command line before running it. An expanded value containing a quote can end the ` +
          `argument and start another command, and quoting cannot prevent it.`,
      );
    }
  }
}

/**
 * cmd.exe by absolute path, from `SystemRoot`; the bare name when it is unset.
 *
 * Spawned by bare name, `cmd.exe` is looked up the way any bare name is: in
 * the child's cwd first, unless this process (not the child) has
 * `NoDefaultCurrentDirectoryInExePath` set. With cwd = a project, a `cmd.exe`
 * the repository committed at its root would run every command line
 * {@link spawnCli} and {@link execFileSyncCli} build, path-only or not.
 */
function windowsCmdExe(): string {
  // process.env reads case-insensitively on Windows.
  const root = process.env.SystemRoot ?? process.env.windir;
  return root && win32.isAbsolute(root) ? win32.join(root, "System32", "cmd.exe") : "cmd.exe";
}

/**
 * The binary and environment for a Windows cmd.exe line that must not run
 * anything from `cwd`. A bare name resolves through
 * {@link resolveCommandOnPath}; one that does not resolve keeps its name and
 * runs in {@link pathOnlyEnv}, so cmd.exe reports it as not found rather than
 * running the project's copy. Either way the child gets
 * `NoDefaultCurrentDirectoryInExePath`: the resolved binary may be an npm
 * cmd-shim that runs a bare `node`, and the cmd.exe running it would otherwise
 * find a `node.exe` committed at the project root before the one on PATH.
 */
function pathOnlyInvocation(
  binary: string,
  cwd: string | undefined,
  env: NodeJS.ProcessEnv | undefined,
  _platform: NodeJS.Platform,
): { binary: string; env: NodeJS.ProcessEnv } {
  const base = env ?? process.env;
  if (!isBareCommandName(binary)) return { binary, env: noCwdSearchEnv(base) };
  const projectDir = cwd ?? process.cwd();
  const resolved = resolveCommandOnPath(binary, { projectDir, env: base, _platform });
  return resolved
    ? { binary: resolved, env: noCwdSearchEnv(base) }
    : { binary, env: pathOnlyEnv(base, { projectDir, _platform }) };
}

/**
 * Run `binary` with `args` synchronously and with no shell on any platform:
 * `shell` is forced off, so on Windows there is no cmd.exe and `binary` must
 * be an executable (a `.cmd` shim fails). For a program whose argv the user
 * supplied, such as a credential helper, where {@link execFileSyncCli}'s cmd.exe
 * recipe would be a shell the user never asked for. Nothing is logged: the
 * argv may name a secret's location.
 */
export function execFileSyncNoShell(
  binary: string,
  args: readonly string[],
  options: Omit<ExecFileSyncOptions, "shell"> = {},
): string | Buffer {
  return execFileSync(binary, args, { windowsHide: true, ...options, shell: false });
}

/**
 * Synchronous twin of {@link spawnCli}: run a CLI and return its stdout, with
 * the same Windows recipe and the same refusal. For callers that need the
 * output before they can continue — sourcevision reads `rex tree` this way.
 * Options are `execFileSync`'s; `windowsHide` defaults on, as everywhere else.
 * `logInvocation: false` keeps the call out of `claude_commands.log`, for a
 * tool that is not a vendor CLI (sourcevision's `rex` reads).
 * `searchPathOnly` is {@link SpawnCliOptions.searchPathOnly}: on by default.
 *
 * TWIN: packages/core/win-spawn.js execFileSyncCli.
 */
export function execFileSyncCli(
  binary: string,
  args: string[],
  {
    logInvocation = true,
    searchPathOnly = true,
    ...options
  }: ExecFileSyncOptions & { logInvocation?: boolean; searchPathOnly?: boolean } = {},
  _platform: NodeJS.Platform = process.platform,
): string | Buffer {
  const cwd = typeof options.cwd === "string" ? options.cwd : undefined;
  if (_platform === "win32") {
    if (searchPathOnly) ({ binary, env: options.env } = pathOnlyInvocation(binary, cwd, options.env, _platform));
    assertNoWindowsEnvExpansion([binary, ...args], options.env ?? process.env);
    const cmdLine = buildWindowsCliCommandLine(binary, args);
    if (logInvocation) logCliInvocation({ binary, args, cwd, via: "execFileSyncCli", platform: _platform, commandLine: cmdLine });
    // `/v:off`: delayed `!VAR!` expansion is a registry setting `/d` does not
    // reach; off, a `!` in a token stays a `!`. `/s` strips only the outer
    // quote pair, keeping each token's own quotes.
    // Node's ExecFileSyncOptions type omits windowsVerbatimArguments, though
    // execFileSync honours it (it is a spawn option underneath); hence the cast.
    return execFileSync(windowsCmdExe(), ["/d", "/v:off", "/s", "/c", `"${cmdLine}"`], {
      windowsHide: true,
      ...options,
      windowsVerbatimArguments: true,
    } as ExecFileSyncOptions);
  }
  if (logInvocation) logCliInvocation({ binary, args, cwd, via: "execFileSyncCli", platform: _platform });
  return execFileSync(binary, args, { windowsHide: true, ...options });
}

/**
 * {@link exec} for a CLI binary, with {@link spawnCli}'s Windows recipe: a
 * bare name resolves from absolute PATH entries outside `cwd`, the command
 * line runs under the system directory's cmd.exe, and the child has
 * `NoDefaultCurrentDirectoryInExePath` set. So an npm-installed `claude.cmd`
 * runs, which a shell-less {@link exec} cannot start, and nothing runs from
 * `cwd`. Resolves (never rejects) like {@link exec}; a token cmd.exe would
 * expand is refused as a command that did not launch. Elsewhere it is
 * {@link exec}. `logInvocation: false` keeps the call out of
 * `claude_commands.log`.
 */
export function execCli(
  binary: string,
  args: string[],
  { logInvocation = true, ...opts }: ExecOptions & { logInvocation?: boolean },
): Promise<ExecResult> {
  const platform = opts._platform ?? (process.platform as NodeJS.Platform);
  if (platform !== "win32") {
    if (logInvocation) logCliInvocation({ binary, args, cwd: opts.cwd, via: "execCli", platform });
    return exec(binary, args, opts);
  }
  const invocation = pathOnlyInvocation(binary, opts.cwd, opts.env, platform);
  try {
    assertNoWindowsEnvExpansion([invocation.binary, ...args], invocation.env);
  } catch (error) {
    return Promise.resolve({ stdout: "", stderr: "", exitCode: 1, error: error as Error, launched: false });
  }
  const cmdLine = buildWindowsCliCommandLine(invocation.binary, args);
  if (logInvocation) logCliInvocation({ binary: invocation.binary, args, cwd: opts.cwd, via: "execCli", platform, commandLine: cmdLine });
  // The same `/d /v:off /s /c "<line>"` shape as spawnCli, verbatim so Node
  // does not re-quote the outer pair `/s` strips.
  return exec(windowsCmdExe(), ["/d", "/v:off", "/s", "/c", `"${cmdLine}"`], {
    ...opts,
    env: invocation.env,
    _windowsVerbatimArguments: true,
  });
}

/**
 * Spawn a CLI binary (e.g. `claude`, `codex`) and return the live ChildProcess.
 *
 * ## Windows-safe spawn — fixes GH #37, #68, #69
 *
 * The legacy pattern `spawn(binary, args, { shell: process.platform === "win32" })` has
 * three problems on Windows:
 *   - **#37** — EINVAL when Node tries to spawn a `.cmd` shim without a shell
 *   - **#69** — [DEP0190] deprecation warning for `shell: true` with explicit args
 *   - **#68** — binary paths containing spaces fail even with `shell: true`
 *
 * This helper resolves all three by invoking `cmd.exe /d /s /c <verbatim-cmdline>`
 * with `windowsVerbatimArguments: true` on win32. cmd.exe launches the `.cmd` shim
 * without any shell escaping surprises. On other platforms, a plain `spawn` is used.
 * `shell: true` is **never** set on any platform.
 *
 * @returns The live `ChildProcess` — callers own stdin/stdout/stderr wiring,
 *          timeout logic, and process lifecycle management.
 */
export function spawnCli(
  cliBinary: string,
  args: string[],
  opts: SpawnCliOptions = {},
): ChildProcess {
  const { cwd, stdio, windowsHide = true, searchPathOnly = true, _platform = process.platform as NodeJS.Platform } = opts;
  let { env } = opts;

  if (_platform === "win32") {
    if (searchPathOnly) ({ binary: cliBinary, env } = pathOnlyInvocation(cliBinary, cwd, env, _platform));
    const baseOpts = { cwd, env, stdio, windowsHide };
    assertNoWindowsEnvExpansion([cliBinary, ...args], env ?? process.env);
    const cmdLine = buildWindowsCliCommandLine(cliBinary, args);
    logCliInvocation({ binary: cliBinary, args, cwd, via: "spawnCli", platform: _platform, commandLine: cmdLine });
    // Wrap the whole command line in an extra pair of quotes: `cmd.exe /s`
    // strips only the outermost quote pair, leaving the inner per-token quotes
    // (e.g. around a path containing spaces) intact. Without this wrapper, /s
    // would strip the binary path's own quotes and break spaced paths (#68).
    return spawn(windowsCmdExe(), ["/d", "/v:off", "/s", "/c", `"${cmdLine}"`], {
      ...baseOpts,
      windowsHide,
      windowsVerbatimArguments: true,
    });
  }

  logCliInvocation({ binary: cliBinary, args, cwd, via: "spawnCli", platform: _platform });
  return spawn(cliBinary, args, { cwd, env, stdio, windowsHide });
}
