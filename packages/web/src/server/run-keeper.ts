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
import { groupHasMembers } from "./run-group.js";
import { noteLine, type KeeperNote } from "./run-notes.js";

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

/** False when the server hasn't taken what it was told before this. */
function tell(note: KeeperNote, then: () => void = () => {}): boolean {
  return process.stdout.write(noteLine(note), () => then());
}
const finish = (note: KeeperNote): void => void tell(note, () => process.exit(0));

const child = spawnCli(bin, args, {
  // Some tools that serve or watch end when their input is closed (esbuild), so an app gets one nobody writes to.
  stdio: [kind === "run" ? "pipe" : "ignore", "pipe", "pipe"],
  // Python keeps its output back when it isn't a terminal, and with it the address.
  env: { ...process.env, PYTHONUNBUFFERED: "1" },
  treeKill: true,
});
// Node closes `child.stdin` when the command itself ends, and what it started may still have that input.
// Taken off here, it stays open until this program ends; `child.stdio` still holds it.
child.stdin = null;
if (child.pid) tell({ pid: child.pid });

// The command is read no faster than the server takes it. What isn't read waits in the command, not in here.
let unheard = false;
const streams = [child.stdout, child.stderr];
const readOn = (): void => { for (const stream of streams) stream?.resume(); };
for (const stream of streams) {
  stream?.setEncoding("utf8").on("data", (said: string) => {
    const taken = tell(stream === child.stderr ? { said, err: true } : { said });
    if (!taken && !unheard) for (const each of streams) each?.pause();
  });
}
process.stdout.on("drain", readOn);
// Nobody reads this once the server is gone. What is left to do is to end the command, which may still have to write.
process.stdout.on("error", () => {
  unheard = true;
  readOn();
});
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
