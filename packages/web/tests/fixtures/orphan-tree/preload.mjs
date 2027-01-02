/**
 * Loaded through NODE_OPTIONS=--import into every node process under a test
 * dashboard. When NDX_TEST_ORPHAN_DIR is set:
 *
 * - in the hench CLI that `ndx work` spawns, it starts a leaf through a shell and
 *   holds the run open forever, instead of running hench;
 * - in `sourcevision analyze`, it starts the same kind of leaf, then keeps the
 *   real CLI alive past its own natural finish, so the analysis is still
 *   "running".
 *
 * Either tool registers as `<tool>` with the test's liveness probe
 * (report.mjs), and its leaf as `<tool>-leaf`; `web serve` registers as
 * `web-serve` and exits when its connection is ended, and appends its exit code
 * to the file NDX_TEST_SERVE_EXIT_FILE names, when set. Once a
 * SIGTERM or SIGINT arrives, exit is no longer held: analyze's stop handler
 * really exits with 128 + signal, and a backstop exits the same way when no
 * other handler does, so the watchdog's self-kill takes the tool down too.
 *
 * A shell is the point: on Windows libuv's job object reaps a node child of a
 * killed node parent by itself, but not a process a shell started, which is
 * where an orphaned vendor CLI or test runner lives (tests/shell-spawn-inventory.md).
 */
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { fileURLToPath } from "node:url";
import { reportLiveness } from "./report.mjs";

const dir = process.env.NDX_TEST_ORPHAN_DIR;
const entry = process.argv[1] ?? "";
const tool = /[\\/]hench[\\/]dist[\\/]cli[\\/]index\.js$/.test(entry)
  ? "hench"
  : /[\\/]sourcevision[\\/]dist[\\/]cli[\\/]index\.js$/.test(entry) && process.argv[2] === "analyze"
    ? "sourcevision"
    : null;

// `web serve` itself registers as `web-serve`, so a test can stop a server it
// holds no handle to (one whose starter it killed) by ending the connection.
const serving = /[\\/]web[\\/]dist[\\/]cli[\\/]index\.js$/.test(entry) && process.argv[2] === "serve";
if (dir && serving) reportLiveness("web-serve", (code) => process.exit(code));
// Its own file, written synchronously: once its starter is dead, its stdout and
// stderr have no reader and nobody else can collect the code.
const exitFile = process.env.NDX_TEST_SERVE_EXIT_FILE;
if (serving && exitFile) process.on("exit", (code) => appendFileSync(exitFile, `${code}\n`));

if (dir && tool) {
  // Installed before the CLI's own handlers, so it runs first and marks the
  // stop before analyze's handler calls process.exit.
  let stopping = false;
  const realExit = process.exit.bind(process);
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      stopping = true;
      // The backstop is only for a process no other handler will end: the
      // hench stand-in, or analyze once its natural finish removed its stop
      // handlers. While analyze's handler is attached (it was registered after
      // this one, so it is still counted here), ending the process is its job;
      // exiting for it would let a handler that no longer exits pass the test.
      if (process.listenerCount(signal) > 1) return;
      setImmediate(() => realExit(128 + osConstants.signals[signal]));
    });
  }
  // The real exit: analyze's no-op replacement below would swallow it.
  reportLiveness(tool, realExit);

  const leaf = fileURLToPath(new URL("./leaf.mjs", import.meta.url));
  if (process.platform === "win32") {
    // `/s` strips the outer quotes and keeps the inner ones.
    spawn("cmd.exe", ["/d", "/s", "/c", `""${process.execPath}" "${leaf}" ${tool}"`], {
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  } else {
    // leaf.sh runs its arguments, never a command string built from them.
    const script = fileURLToPath(new URL("./leaf.sh", import.meta.url));
    spawn("sh", [script, process.execPath, leaf, tool], { stdio: "ignore" });
  }
  setInterval(() => {}, 60_000);
  if (tool === "hench") {
    await new Promise(() => {});
  } else {
    process.exit = (code) => (stopping ? realExit(code) : undefined);
    process.on("uncaughtException", () => {});
  }
}
