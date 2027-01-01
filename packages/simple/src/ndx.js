// Runs `ndx` as a child process. This package never imports n-dx code.
// Writes are serialized: n-dx's PRD writers must not run concurrently.
import { execFile } from "node:child_process";

export function createRunner({ cwd, env = process.env, execPath = process.execPath }) {
  const viaNode = Boolean(env.NDX_BIN);
  const cmd = viaNode ? execPath : "ndx";
  const prefix = viaNode ? [env.NDX_BIN] : [];
  let queue = Promise.resolve();

  function exec(args, { timeout = 60_000 } = {}) {
    return new Promise((resolve) => {
      execFile(
        cmd,
        [...prefix, ...args],
        { cwd, env, timeout, maxBuffer: 20 * 1024 * 1024 },
        (err, stdout, stderr) => {
          resolve({
            ok: !err,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
            timedOut: Boolean(err && err.killed),
          });
        },
      );
    });
  }

  function parseJson(text) {
    const start = text.search(/[{[]/);
    if (start < 0) throw new Error("No JSON in output");
    return JSON.parse(text.slice(start));
  }

  function fail(res, what) {
    const msg = (res.stderr || res.stdout || "").trim().split("\n").slice(-3).join(" ");
    return new Error(res.timedOut ? `${what} timed out` : `${what} failed${msg ? `: ${msg}` : ""}`);
  }

  return {
    cwd,
    /** Read-only call, may run alongside anything. */
    async readJson(args, opts) {
      const res = await exec(args, opts);
      if (!res.ok) throw fail(res, args[0]);
      return parseJson(res.stdout);
    },
    /** PRD write: one at a time. Returns parsed JSON when there is any. */
    write(args, opts) {
      const run = queue.then(async () => {
        const res = await exec(args, opts);
        if (!res.ok) throw fail(res, args[0]);
        try {
          return parseJson(res.stdout);
        } catch {
          return {};
        }
      });
      queue = run.catch(() => {});
      return run;
    },
    command() {
      return { cmd, args: prefix };
    },
  };
}
