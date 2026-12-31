/**
 * The program that stands between this server and a project's own command.
 *
 * Run as `node run-keeper.js <run|build> <bin> [args…]` in the project's
 * folder, by `run-slot.ts` alone. It starts the command, passes on what the
 * command says, and ends everything the command started when it is told to, or
 * when the server is gone.
 *
 * ## Why something stands between
 *
 * A server that is killed outright runs no cleanup, and the project's command
 * can't be asked to notice. This program can: the server holds the other end of
 * its stdin, and the operating system closes that end however the server died.
 * The alternative was a record on disk that the next server reads to find and
 * end what the last one left. That leaves the app running until there is a next
 * server, and has to prove that a process id still names the same process.
 *
 * The end of stdin is used and not `watchParentProcess`, because `cmd.exe`
 * stands between this program and the server on Windows. That dies with the
 * server; this one, outside the server's job object, should not (not tried on
 * a Windows machine by hand, only by the tests that run there).
 *
 * ## What it can't find
 *
 * On POSIX the command leads a process group, so what it started is found after
 * the command itself has ended. A program that left the group on purpose (a
 * daemon) is found only while its parents are there to lead to it. On Windows
 * there is no group: once the command has ended, what it left can't be found,
 * and is known only by the output it still holds open. Then this says `left`.
 *
 * @module web/server/run-keeper
 */

import { spawnCli, terminateProcessTree } from "@n-dx/llm-client";

/** What it tells the server, one JSON object on a line of stdout. */
export type KeeperNote =
  /** The command's process id, and on POSIX its group's. */
  | { pid: number }
  /** Something the command wrote. */
  | { said: string }
  /** It is over: the command's exit code, null when a signal ended it. */
  | { ended: number | null }
  /** The command could not be started. */
  | { error: string }
  /** It was told to stop, and something is still running. */
  | { left: true };

/** How often a group whose command has ended is looked at. */
const LOOK_MS = 200;
/** How long the last of the output has to arrive after everything was ended. */
const SETTLE_MS = 2_000;

const [kind, bin, ...args] = process.argv.slice(2);
if (!bin) throw new Error("run-keeper: no command was named");

let exitCode: number | null = null;
let closed = false;
let serverGone = false;
let stopping = false;
/** While the tree is being ended: leaving now would call off the forced kill. */
let ending = false;
/** Whether the command's group has to be empty before it is over. */
let wholeGroup = kind === "run";

function tell(note: KeeperNote, then: () => void = () => {}): void {
  process.stdout.write(JSON.stringify(note) + "\n", () => then());
}
const finish = (note: KeeperNote): void => tell(note, () => process.exit(0));

// Nobody reads this once the server is gone. What is left to do is to end the command.
process.stdout.on("error", () => {});

const child = spawnCli(bin, args, { stdio: ["ignore", "pipe", "pipe"], treeKill: true });
if (child.pid) tell({ pid: child.pid });
for (const stream of [child.stdout, child.stderr]) {
  stream?.setEncoding("utf8").on("data", (said: string) => tell({ said }));
}
child.on("error", (err) => { if (!child.pid) finish({ error: err.message }); });
child.on("close", (code) => {
  exitCode = code;
  closed = true;
  look();
});

/**
 * It is over once the command has ended and nothing holds its output. An app
 * can close its output and go on, so its group has to be empty too. A build is
 * over when it says so: a helper it leaves for the next one is none of ours.
 * One that is told to stop has to be gone entirely, as an app has.
 */
function look(): void {
  if (!child.pid) return;
  if (ending || (wholeGroup && groupHasMembers(child.pid))) setTimeout(look, LOOK_MS);
  else finish({ ended: exitCode });
}

function groupHasMembers(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    // No such group: it is empty, or this is Windows, which has none.
    return false;
  }
}

/** {@link look} ends this program when it worked, so what comes after the wait is that it did not. */
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = ending = wholeGroup = true;
  await terminateProcessTree(child, { spawnedAsGroupLeader: true, outputStillOpen: !closed });
  ending = false;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  stopping = false;
  if (serverGone) process.exit(1);
  tell({ left: true });
}

function leave(): void {
  serverGone = true;
  void stop();
}

process.stdin.on("data", () => void stop());
process.stdin.on("end", leave);
process.stdin.on("error", leave);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, leave);
