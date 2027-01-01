/**
 * Preload (`NODE_OPTIONS=--import=<file URL>`) that takes a dashboard server's
 * port before the server checks it, as another process can between `ndx start`
 * choosing a port and the server binding it.
 *
 * Acts only in the server process (`… serve --port=N <dir>`); every other node
 * process that inherits NODE_OPTIONS runs untouched. The top-level await holds
 * back the server's own code until the port is taken. A port another process
 * holds is waited for, up to WAIT_LIMIT_MS; after that the server process fails.
 *
 * NDX_TEST_PORT_THIEF_LOG   file that receives JSON: the taken port, as the proof,
 *                           or a message saying why it was not taken
 * NDX_TEST_PORT_THIEF_EXIT  "1" ends the server process once the port is taken
 */
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";

/** Inside the 30 s `ndx start` waits, with room for the server's own start. */
const WAIT_LIMIT_MS = 15_000;

const portArg = process.argv.find((arg) => arg.startsWith("--port="));

if (process.argv[2] === "serve" && portArg) {
  const port = Number(portArg.slice("--port=".length));
  const takePort = () => new Promise((resolve, reject) => {
    const thief = createServer((socket) => socket.destroy());
    thief.once("error", reject);
    thief.listen(port, "127.0.0.1", () => {
      thief.unref();
      resolve();
    });
  });
  const deadline = Date.now() + WAIT_LIMIT_MS;
  for (let waiting = false; ; waiting = true) {
    try {
      await takePort();
      break;
    } catch (err) {
      const timedOut = Date.now() >= deadline;
      if (err.code !== "EADDRINUSE" || timedOut) {
        const reason = timedOut ? `another process still held it after ${WAIT_LIMIT_MS} ms` : err.message;
        const message = `port-thief could not take port ${port}: ${reason}`;
        // `ndx start --background` drops this process's output.
        writeFileSync(process.env.NDX_TEST_PORT_THIEF_LOG, JSON.stringify(message));
        throw new Error(message, { cause: err });
      }
      if (!waiting) console.error(`port-thief: waiting for port ${port}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  writeFileSync(process.env.NDX_TEST_PORT_THIEF_LOG, String(port));
  if (process.env.NDX_TEST_PORT_THIEF_EXIT === "1") process.exit(1);
}
