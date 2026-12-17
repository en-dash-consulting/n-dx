/**
 * Registers this process with the test's liveness probe, the protocol of
 * `standInReportScript` in tests/helpers/stand-in-liveness.ts: one line
 * `{"name","pid"}` over a connection the OS closes when the process dies.
 * Does nothing when NDX_STAND_IN_LIVENESS_PORT is unset.
 *
 * A failed connection calls `exit`, so a closed connection always means a dead
 * stand-in. The socket is unref'd: it never keeps the process alive.
 */
import { connect } from "node:net";

export function reportLiveness(name, exit) {
  const port = process.env.NDX_STAND_IN_LIVENESS_PORT;
  if (!port) return;
  const socket = connect(Number(port), "127.0.0.1", () => {
    socket.write(JSON.stringify({ name, pid: process.pid }) + "\n");
  });
  socket.on("error", () => exit(3));
  socket.unref();
}
