/**
 * Loaded into `ndx work` in a real terminal: hench is replaced by a loop that
 * waits and ends well when it is stopped, and the update check answers late.
 * Then `ndx work` is still there after hench has gone, and its Ctrl-C question
 * can reach the person.
 */
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const originalSpawn = childProcess.spawn;

childProcess.spawn = function patchedSpawn(command, args = [], options) {
  if (Array.isArray(args) && /[\\/]hench[\\/]dist[\\/]cli[\\/]index\.js$/.test(String(args[0]))) {
    const waiting =
      "process.on('SIGTERM', () => process.exit(0)); process.stdout.write('HENCH-WAITING\\n'); setInterval(() => {}, 1000);";
    const env = { ...(options?.env ?? process.env), NODE_OPTIONS: "" };
    return originalSpawn.call(this, command, ["-e", waiting], { ...options, env });
  }
  return originalSpawn.call(this, command, args, options);
};
syncBuiltinESMExports();

// The harness's network guard is loaded after this and sets `fetch` too, so an ordinary assignment would not last.
const unanswered = () => new Promise(() => {});
Object.defineProperty(globalThis, "fetch", { get: () => unanswered, set() {} });
