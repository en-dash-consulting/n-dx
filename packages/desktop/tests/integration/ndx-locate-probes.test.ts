import { readFileSync, statSync } from "node:fs";
import { delimiter, join, normalize } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readLoginShellPath, runBounded, startHubDetached } from "../../src/main/hub-launch.js";
import { tempScripts } from "../helpers/temp-scripts.js";

const NVM = normalize("/Users/me/.nvm/versions/node/v22.12.0/bin");

// The probes run real processes; the app targets macOS, and these use POSIX shells and process groups.
describe.skipIf(process.platform === "win32")("bounded probes", () => {
  const { tempDir, script, cleanup } = tempScripts();
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  function isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw err;
    }
  }

  it("returns stdout on exit 0 and null on failure or a missing binary", async () => {
    expect(await runBounded(process.execPath, ["-e", "process.stdout.write('v22.1.0')"])).toBe("v22.1.0");
    expect(await runBounded(process.execPath, ["-e", "process.exit(3)"])).toBeNull();
    expect(await runBounded(join(tempDir(), "missing"), [])).toBeNull();
  });

  it("gives up at the timeout and kills the child's process group", async () => {
    // The shell starts `sleep` as a separate process in its group: the group kill must reach it.
    // The test owns the clock, so the timeout fires only once `sleep` has started, however loaded the machine.
    const pidFile = join(tempDir(), "sleep.pid");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const result = runBounded(script(`sleep 30 &\necho $! > "${pidFile}"\nwait`), [], { timeoutMs: 200 });
    while (!statSync(pidFile, { throwIfNoEntry: false })?.size) await new Promise((r) => setImmediate(r));
    vi.advanceTimersByTime(200);
    vi.useRealTimers();
    expect(await result).toBeNull();
    const sleeper = Number(readFileSync(pidFile, "utf-8"));
    await expect.poll(() => isAlive(sleeper)).toBe(false);
  });

  it("caps the output it keeps", async () => {
    const out = await runBounded(process.execPath, ["-e", "process.stdout.write('x'.repeat(10000))"], { maxBytes: 100 });
    expect(out).toHaveLength(100);
  });

  it("reads PATH from a login shell that prints noise, passing it -i -l -c", async () => {
    // A stand-in shell: rc noise, then run the -c script as sh would.
    const shell = script(`echo "rc says hello"\n[ "$1 $2 $3" = "-i -l -c" ] || exit 9\nexec /bin/sh -c "$4"`);
    expect(await readLoginShellPath(shell, { env: { PATH: `${NVM}${delimiter}/usr/bin${delimiter}/bin` } })).toBe(`${NVM}${delimiter}/usr/bin${delimiter}/bin`);
  });

  it("is null when the shell fails or hangs", async () => {
    expect(await readLoginShellPath(script("exit 1"))).toBeNull();
    expect(await readLoginShellPath(script("sleep 30"), { timeoutMs: 200 })).toBeNull();
  });

  it("starts `ndx start <dir>` with the given PATH and reports how it exited", async () => {
    const dir = tempDir();
    const out = join(dir, "seen");
    const ndx = script(`printf '%s|%s' "$*" "$PATH" > "${out}"\nexit 3`);
    const started = await startHubDetached({ ndxBin: ndx, projectDir: dir, port: null, env: { PATH: `${NVM}${delimiter}/usr/bin${delimiter}/bin` } });
    expect(await started.exited).toBe(3);
    expect(readFileSync(out, "utf-8")).toBe(`start ${dir}|${NVM}${delimiter}/usr/bin${delimiter}/bin`);
  });
});
