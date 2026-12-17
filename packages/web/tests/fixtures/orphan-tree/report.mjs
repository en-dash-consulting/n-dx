/**
 * Registers this process with the test's liveness probe, the protocol of
 * `standInReportScript` in tests/helpers/stand-in-liveness.ts: one line
 * `{"name","pid","token"}` over a connection the OS closes when the process
 * dies. Does nothing when NDX_STAND_IN_LIVENESS_PORT is unset.
 *
 * A failed or closed connection calls `exit`, once, so a closed connection
 * always means a dead stand-in and the probe stops a stand-in by ending it.
 * The socket is unref'd: it never keeps the process alive.
 */
import { connect } from "node:net";

export function reportLiveness(name, exit) {
  const port = process.env.NDX_STAND_IN_LIVENESS_PORT;
  if (!port) return;
  const token = process.env.NDX_STAND_IN_LIVENESS_TOKEN;
  let exiting = false;
  const stop = () => {
    if (exiting) return;
    exiting = true;
    exit(3);
  };
  const socket = connect(Number(port), "127.0.0.1", () => {
    socket.write(JSON.stringify({ name, pid: process.pid, token }) + "\n");
  });
  socket.on("error", stop);
  socket.on("close", stop);
  socket.unref();
}
