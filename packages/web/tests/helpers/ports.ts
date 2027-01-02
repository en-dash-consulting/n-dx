import { createServer, type Server } from "node:net";
import { checkPort } from "../../src/server/port.js";

/** Hold `port` on loopback, where the dashboard listens; 0 takes an ephemeral one. */
export function holdPort(port = 0): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/**
 * Occupy two consecutive ports outside 3117–3200 and below every OS's
 * ephemeral range (Linux starts at 32768, macOS and Windows at 49152). macOS
 * hands ephemeral ports out in sequence, so beside an OS-assigned port an
 * ephemeral answer looks like a nearby one.
 */
export async function occupyPairBelowEphemeral(servers: Server[]): Promise<number> {
  for (let port = 21000; port < 30000; port += 2) {
    if (!(await checkPort(port)).available || !(await checkPort(port + 1)).available) continue;
    servers.push(await holdPort(port), await holdPort(port + 1));
    return port;
  }
  throw new Error("No two consecutive free ports between 21000 and 30000");
}
