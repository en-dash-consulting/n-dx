/**
 * Liveness of test stand-in processes, judged by a connection, not a PID.
 *
 * `process.kill(pid, 0)` cannot tell a stand-in from a process that took its
 * PID after it died. Windows reuses PIDs quickly on a busy runner, and a reused
 * PID owned by another user answers EPERM, which a probe that treats every
 * error but ESRCH as "alive" reads as survival (main run 49813552658).
 *
 * Here each stand-in connects to a server the test starts and sends its name,
 * its PID and the probe's per-run token. The OS closes that connection when the
 * process dies, so an open connection means the stand-in itself is still
 * running. A PID is never signalled: an open socket does not prove the PID it
 * reported is its own. Stopping goes through the connection instead — the
 * probe ends it, and the stand-in exits when its connection closes.
 */

import { randomUUID } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";

/** Env var naming the probe's port, read by {@link standInReportScript}. */
export const LIVENESS_PORT_ENV = "NDX_STAND_IN_LIVENESS_PORT";
/** Env var carrying the probe's per-run token; a registration without it is refused. */
export const LIVENESS_TOKEN_ENV = "NDX_STAND_IN_LIVENESS_TOKEN";

/** A registration line longer than this is refused rather than buffered. */
const MAX_LINE = 4096;

/**
 * CommonJS snippet a stand-in runs (inside `node -e`) to register as `name`.
 * The stand-in exits when its connection fails or closes, so a closed
 * connection always means a dead stand-in, and ending it stops the stand-in.
 */
export function standInReportScript(name: string): string {
  return `
    {
      let exiting = false;
      const exit = () => { if (!exiting) { exiting = true; process.exit(3); } };
      const socket = require('node:net').connect(Number(process.env.${LIVENESS_PORT_ENV}), '127.0.0.1', () => {
        socket.write(JSON.stringify({ name: ${JSON.stringify(name)}, pid: process.pid, token: process.env.${LIVENESS_TOKEN_ENV} }) + '\\n');
      });
      socket.on('error', exit);
      socket.on('close', exit);
    }
  `;
}

interface StandIn {
  /** Reported by the stand-in; for diagnostics only, never a signal target. */
  pid: number;
  open: boolean;
  socket: Socket;
  closed: Promise<void>;
}

export interface LivenessProbe {
  readonly port: number;
  /** Port and token for a child's env: `{ ...process.env, ...probe.env }`. */
  readonly env: Readonly<Record<string, string>>;
  /** Names of registered stand-ins whose connection is still open. */
  alive(): string[];
  isAlive(name: string): boolean;
  /** Resolves once every name has registered; rejects naming the missing ones. */
  waitForRegistered(names: readonly string[], timeoutMs: number): Promise<void>;
  /**
   * Ends the connection of every still-connected stand-in, which it treats as
   * an order to exit, and resolves once each has closed. Rejects naming every
   * stand-in still connected after `timeoutMs`. Never sends a signal.
   */
  stopSurvivors(timeoutMs: number): Promise<void>;
  close(): Promise<void>;
}

/** The registration a line carries, or null when it must be refused. */
function parseRegistration(line: string, token: string): { name: string; pid: number } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(line); }
  catch { return null; }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { name, pid, token: sent } = parsed as Record<string, unknown>;
  if (sent !== token) return null;
  if (typeof name !== "string" || name.length === 0) return null;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return null;
  return { name, pid };
}

export async function startLivenessProbe(): Promise<LivenessProbe> {
  const token = randomUUID();
  const standIns = new Map<string, StandIn>();
  const sockets = new Set<Socket>();
  let changed: () => void = () => {};

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    let buffer = "";
    let entry: StandIn | undefined;
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      if (entry) return;
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline < 0) {
        if (buffer.length > MAX_LINE) socket.destroy();
        return;
      }
      const registration = parseRegistration(buffer.slice(0, newline), token);
      if (!registration || standIns.has(registration.name)) {
        socket.destroy();
        return;
      }
      entry = { pid: registration.pid, open: true, socket, closed };
      standIns.set(registration.name, entry);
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
    env: { [LIVENESS_PORT_ENV]: String(address.port), [LIVENESS_TOKEN_ENV]: token },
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
    async stopSurvivors(timeoutMs) {
      const open = [...standIns].filter(([, s]) => s.open);
      if (open.length === 0) return;
      for (const [, standIn] of open) standIn.socket.end();
      let timer: NodeJS.Timeout | undefined;
      const timedOut = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
      try {
        const outcome = await Promise.race([Promise.all(open.map(([, s]) => s.closed)), timedOut]);
        if (outcome !== "timeout") return;
      } finally {
        clearTimeout(timer);
      }
      const survivors = open.filter(([, s]) => s.open).map(([name, s]) => `${name} (reported pid ${s.pid})`);
      if (survivors.length > 0) {
        throw new Error(`Stand-ins still connected ${timeoutMs} ms after their connection was ended: ${survivors.join(", ")}`);
      }
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
