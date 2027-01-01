/**
 * Preload (`NODE_OPTIONS=--import=<file URL>`) that takes a dashboard server's
 * port before the server checks it, as another process can between `ndx start`
 * choosing a port and the server binding it.
 *
 * Acts only in the server process (`… serve --port=N <dir>`); every other node
 * process that inherits NODE_OPTIONS runs untouched. The top-level await holds
 * back the server's own code until the port is taken.
 *
 * NDX_TEST_PORT_THIEF_LOG   file that receives the taken port, as the proof
 * NDX_TEST_PORT_THIEF_EXIT  "1" ends the server process once the port is taken
 */
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";

const portArg = process.argv.find((arg) => arg.startsWith("--port="));

if (process.argv[2] === "serve" && portArg) {
  const port = Number(portArg.slice("--port=".length));
  await new Promise((resolve, reject) => {
    const thief = createServer((socket) => socket.destroy());
    thief.once("error", reject);
    thief.listen(port, "127.0.0.1", () => {
      thief.unref();
      resolve();
    });
  });
  writeFileSync(process.env.NDX_TEST_PORT_THIEF_LOG, String(port));
  if (process.env.NDX_TEST_PORT_THIEF_EXIT === "1") process.exit(1);
}
