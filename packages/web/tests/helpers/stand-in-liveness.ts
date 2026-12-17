/**
 * Liveness of test stand-in processes, judged by a connection, not a PID.
 *
 * `process.kill(pid, 0)` cannot tell a stand-in from a process that took its
 * PID after it died. Windows reuses PIDs quickly on a busy runner, and a reused
 * PID owned by another user answers EPERM, which a probe that treats every
 * error but ESRCH as "alive" reads as survival (main run 49813552658).
 *
 * Here each stand-in connects to a server the test starts and sends its name
 * and PID. The OS closes that connection when the process dies, so an open
 * connection means the stand-in itself is still running. A PID is used only to
 * kill a stand-in whose connection is still open.
 */

import { createServer, type Server, type Socket } from "node:net";

/** Env var naming the probe's port, read by {@link standInReportScript}. */
export const LIVENESS_PORT_ENV = "NDX_STAND_IN_LIVENESS_PORT";

/**
 * CommonJS snippet a stand-in runs (inside `node -e`) to register as `name`.
 * A stand-in whose connection fails exits, so a closed connection always
 * means a dead stand-in.
 */
export function standInReportScript(name: string): string {
  return `
    {
      const socket = require('node:net').connect(Number(process.env.${LIVENESS_PORT_ENV}), '127.0.0.1', () => {
        socket.write(JSON.stringify({ name: ${JSON.stringify(name)}, pid: process.pid }) + '\\n');
      });
      socket.on('error', () => process.exit(3));
    }
  `;
}

type Kill = (pid: number, signal: NodeJS.Signals) => void;

interface StandIn {
  pid: number;
  open: boolean;
}

export interface LivenessProbe {
  readonly port: number;
  /** Names of registered stand-ins whose connection is still open. */
  alive(): string[];
  isAlive(name: string): boolean;
  /** Resolves once every name has registered; rejects naming the missing ones. */
  waitForRegistered(names: readonly string[], timeoutMs: number): Promise<void>;
  /**
   * SIGKILLs only the stand-ins whose connection is still open. Attempts every
   * one, then throws naming each failure other than ESRCH.
   */
  killSurvivors(kill?: Kill): void;
  close(): Promise<void>;
}

export async function startLivenessProbe(): Promise<LivenessProbe> {
  const standIns = new Map<string, StandIn>();
  const sockets = new Set<Socket>();
  let changed: () => void = () => {};

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    let buffer = "";
    let entry: StandIn | undefined;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (entry || newline < 0) return;
      const { name, pid } = JSON.parse(buffer.slice(0, newline)) as { name: string; pid: number };
      entry = { pid, open: true };
      standIns.set(name, entry);
      changed();
    });
    // A process killed outright on Windows resets the connection: the error
    // is the death we are waiting for, and "close" follows it.
    socket.on("error", () => { if (entry) entry.open = false; });
    socket.on("close", () => {
      sockets.delete(socket);
      if (entry) entry.open = false;
      changed();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("liveness probe has no TCP port");

  const alive = (): string[] => [...standIns].filter(([, s]) => s.open).map(([name]) => name);

  return {
    port: address.port,
    alive,
    isAlive: (name) => standIns.get(name)?.open === true,
    waitForRegistered(names, timeoutMs) {
      const missing = () => names.filter((name) => !standIns.has(name));
      if (missing().length === 0) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          changed = () => {};
          reject(new Error(`Stand-ins never registered with the liveness probe: ${missing().join(", ")}`));
        }, timeoutMs);
        changed = () => {
          if (missing().length > 0) return;
          clearTimeout(timer);
          changed = () => {};
          resolve();
        };
      });
    },
    killSurvivors(kill = (pid, signal) => { process.kill(pid, signal); }) {
      const failures: Error[] = [];
      for (const [name, standIn] of standIns) {
        if (!standIn.open) continue;
        try { kill(standIn.pid, "SIGKILL"); }
        catch (error) {
          // It died after its last check and before its "close" event ran.
          if ((error as NodeJS.ErrnoException).code === "ESRCH") continue;
          failures.push(new Error(`${name} (pid ${standIn.pid}): ${(error as Error).message}`, { cause: error }));
        }
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, `Could not kill stand-ins: ${failures.map((f) => f.message).join("; ")}`);
      }
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
