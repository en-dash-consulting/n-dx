/**
 * Loaded through NODE_OPTIONS=--import into every node process under a test
 * dashboard. When NDX_TEST_ORPHAN_DIR is set:
 *
 * - in the hench CLI that `ndx work` spawns, it starts a leaf through a shell and
 *   holds the run open forever, instead of running hench;
 * - in `sourcevision analyze`, it starts the same kind of leaf, then keeps the
 *   real CLI alive past its own exit, so the analysis is still "running".
 *
 * A shell is the point: on Windows libuv's job object reaps a node child of a
 * killed node parent by itself, but not a process a shell started, which is
 * where an orphaned vendor CLI or test runner lives (tests/shell-spawn-inventory.md).
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = process.env.NDX_TEST_ORPHAN_DIR;
const entry = process.argv[1] ?? "";
const tool = /[\\/]hench[\\/]dist[\\/]cli[\\/]index\.js$/.test(entry)
  ? "hench"
  : /[\\/]sourcevision[\\/]dist[\\/]cli[\\/]index\.js$/.test(entry) && process.argv[2] === "analyze"
    ? "sourcevision"
    : null;

if (dir && tool) {
  const leaf = fileURLToPath(new URL("./leaf.mjs", import.meta.url));
  if (process.platform === "win32") {
    // `/s` strips the outer quotes and keeps the inner ones.
    spawn("cmd.exe", ["/d", "/s", "/c", `""${process.execPath}" "${leaf}" "${dir}" ${tool}"`], {
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  } else {
    // `; :` keeps sh from exec'ing node in its own place.
    spawn("sh", ["-c", '"$0" "$1" "$2" "$3"; :', process.execPath, leaf, dir, tool], { stdio: "ignore" });
  }
  setInterval(() => {}, 60_000);
  if (tool === "hench") {
    await new Promise(() => {});
  } else {
    process.exit = () => undefined;
    process.on("uncaughtException", () => {});
  }
}
