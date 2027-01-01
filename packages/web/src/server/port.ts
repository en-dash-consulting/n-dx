/**
 * Port availability detection and dynamic allocation.
 *
 * Provides utilities for checking whether a TCP port is available and
 * finding another one near it or within a configurable range.
 *
 * Used by the server startup code to gracefully fall back when the
 * configured port (default 3117) is already occupied.
 */

import { createServer, createConnection, type Server } from "node:net";

const LOOPBACK_HOST = "127.0.0.1";

/** Default port range for fallback allocation. */
export const DEFAULT_PORT = 3117;
export const PORT_RANGE_START = 3117;
export const PORT_RANGE_END = 3200;

/** Highest valid TCP port. */
const MAX_PORT = 65535;

/**
 * Listens tried before giving up. Servers that chose the same port lose one
 * rival per round, so this also limits how many can be sure to start together.
 */
const MAX_LISTEN_ATTEMPTS = 10;

export interface PortCheckResult {
  /** Whether the requested port is available. */
  available: boolean;
  /** The port that was checked. */
  port: number;
  /** Error details if the port is unavailable (e.g. "EADDRINUSE", "EACCES"). */
  error?: string;
}

export interface PortAllocationResult {
  /** The port that is available and should be used. */
  port: number;
  /** Whether this is the originally requested port (true) or a fallback (false). */
  isOriginal: boolean;
  /**
   * Whether the request could **not** be honoured, so a different port was
   * substituted.
   *
   * Not the inverse of {@link isOriginal}, and that gap is the reason this
   * field exists. A requested port of 0 means "any free port": the bound port
   * is not the number asked for, so `isOriginal` is false — but the request
   * was satisfied exactly, so nothing fell back. Callers that read
   * `!isOriginal` as "your port was taken" announced `Port 0 is in use` and
   * reported a fallback to programmatic callers, both untrue.
   *
   * Report to a user, or branch on, this field. `isOriginal` answers only the
   * narrower question of whether the number matched.
   */
  isFallback: boolean;
  /** The originally requested port. */
  requestedPort: number;
}

async function allocateEphemeralPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, LOOPBACK_HOST, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate an ephemeral port.")));
        return;
      }
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(address.port);
      });
    });
  });
}

/**
 * Options controlling the retry behaviour of {@link checkPortWithRetry}
 * and the preferred-port phase of {@link findAvailablePort}.
 */
export interface PortRetryOptions {
  /**
   * Maximum number of retries after the first failure.
   * @default 5
   */
  maxRetries?: number;
  /**
   * Initial delay between retries in milliseconds.
   * Subsequent delays grow by `backoffFactor` (exponential backoff).
   * @default 100
   */
  retryDelayMs?: number;
  /**
   * Multiplier applied to the delay after each retry attempt.
   * A value of `2` doubles the delay each time.
   * @default 2
   */
  backoffFactor?: number;
}

/**
 * Check if a specific port is available for binding.
 *
 * Uses a two-phase approach:
 * 1. Try to connect — if something is already listening, report unavailable.
 * 2. If nothing is listening, try to bind — catches EACCES and other bind errors.
 *
 * This avoids SO_REUSEADDR false positives where a bind-only check might
 * succeed even though the port is already occupied by another process.
 */
export function checkPort(port: number): Promise<PortCheckResult> {
  return new Promise((resolve) => {
    // Phase 1: try to connect — detects if a server is already listening
    const sock = createConnection({ port, host: LOOPBACK_HOST });
    sock.once("connect", () => {
      sock.destroy();
      resolve({ available: false, port, error: "EADDRINUSE" });
    });
    sock.once("error", (connErr: NodeJS.ErrnoException) => {
      sock.destroy();
      if (connErr.code === "ECONNREFUSED") {
        // Nothing listening — phase 2: try to bind to catch permission errors
        const server = createServer();
        server.once("error", (err: NodeJS.ErrnoException) => {
          resolve({ available: false, port, error: err.code ?? err.message });
        });
        server.listen(port, LOOPBACK_HOST, () => {
          server.close(() => {
            resolve({ available: true, port });
          });
        });
      } else {
        // Other connection error (e.g., timeout) — treat as unavailable
        resolve({ available: false, port, error: connErr.code ?? connErr.message });
      }
    });
  });
}

/**
 * Check if a port is available, retrying on transient failures.
 *
 * Wraps {@link checkPort} with a configurable retry loop to handle timing
 * issues during process transitions.  When a server has just been stopped, its
 * port may remain in OS TIME_WAIT state for a short period and appear
 * unavailable even though no process is actively listening.  Retrying with
 * exponential back-off gives the OS time to release the port without forcing
 * the caller to fall back to a different port number.
 *
 * Retries are skipped immediately for non-transient errors such as `EACCES`
 * (permission denied), since those require external intervention and will
 * not resolve on their own.
 *
 * @param port  TCP port number to check.
 * @param opts  Retry configuration.  Defaults suit most startup scenarios.
 */
export async function checkPortWithRetry(
  port: number,
  opts: PortRetryOptions = {},
): Promise<PortCheckResult> {
  const maxRetries = opts.maxRetries ?? 5;
  const initialDelayMs = opts.retryDelayMs ?? 100;
  const backoffFactor = opts.backoffFactor ?? 2;

  let result = await checkPort(port);
  if (result.available) return result;

  // Permission errors won't resolve with retries — fail fast.
  if (result.error === "EACCES") return result;

  let delay = initialDelayMs;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    await new Promise<void>((r) => setTimeout(r, delay));
    result = await checkPort(port);
    if (result.available) return result;
    // Stop retrying if we hit a non-transient error.
    if (result.error === "EACCES") return result;
    delay = Math.round(delay * backoffFactor);
  }

  return result;
}

function permissionDeniedError(port: number): Error {
  return new Error(
    `Permission denied for port ${port}. ` +
    `Try a port above 1024 or run with elevated privileges.`,
  );
}

/** The first available port in [start, end], skipping `exclude`; null when there is none. */
async function firstAvailablePort(start: number, end: number, exclude?: number): Promise<number | null> {
  for (let p = start; p <= end; p++) {
    if (p === exclude) continue;
    if ((await checkPort(p)).available) return p;
  }
  return null;
}

/**
 * Find an available port: `preferred` itself, or a fallback for it.
 *
 * Tries the `preferred` port first (with optional retries to handle transient
 * unavailability during process transitions). When it stays taken:
 *
 * - inside `rangeStart`–`rangeEnd`, scans that range (inclusive) from
 *   `rangeStart`, so the fallback is not necessarily near `preferred`;
 * - outside it, scans the ports just above `preferred`, as many as the range
 *   is wide and never past 65535, then takes an ephemeral port.
 *
 * Pass `retryOpts` to give the preferred port several retry attempts before
 * falling back.  This is useful when the preferred port was just released by a
 * recently stopped server (TIME_WAIT state).
 *
 * The port is checked, not held: another process can take it before the caller
 * listens. {@link listenOnAvailablePort} handles that.
 *
 * @throws {Error} If `preferred` is inside the range and the entire range is taken.
 */
export async function findAvailablePort(
  preferred: number,
  rangeStart: number = PORT_RANGE_START,
  rangeEnd: number = PORT_RANGE_END,
  retryOpts?: PortRetryOptions,
): Promise<PortAllocationResult> {
  // Port 0 is the OS convention for "any free port" — resolve it to a real
  // ephemeral port up front. Probing 0 through checkPort is platform-dependent:
  // on Linux, connect() to port 0 fails ECONNREFUSED, the bind phase then
  // succeeds (binding 0 always does), and the literal 0 came back as the
  // "available" port — which the caller then reported as the bound port and
  // wrote to the port file, and which no client can connect to. On Windows the
  // same connect fails EADDRNOTAVAIL, so the check read as unavailable and the
  // ephemeral fallback below masked the bug.
  if (preferred === 0) {
    const port = await allocateEphemeralPort();
    // Not a fallback: this is the request being satisfied, not substituted.
    return { port, isOriginal: false, isFallback: false, requestedPort: 0 };
  }

  // Try the preferred port first (with retries if opts provided)
  const check = retryOpts !== undefined
    ? await checkPortWithRetry(preferred, retryOpts)
    : await checkPort(preferred);

  if (check.available) {
    return { port: preferred, isOriginal: true, isFallback: false, requestedPort: preferred };
  }

  // If the error is a permission issue, don't try other ports in the same range
  // — the user likely needs elevated privileges
  if (check.error === "EACCES") {
    throw permissionDeniedError(preferred);
  }

  const preferredInFallbackRange = preferred >= rangeStart && preferred <= rangeEnd;
  if (!preferredInFallbackRange) {
    const nearEnd = Math.min(preferred + (rangeEnd - rangeStart), MAX_PORT);
    const port = (await firstAvailablePort(preferred + 1, nearEnd)) ?? (await allocateEphemeralPort());
    return { port, isOriginal: false, isFallback: true, requestedPort: preferred };
  }

  const port = await firstAvailablePort(rangeStart, rangeEnd, preferred);
  if (port !== null) {
    return { port, isOriginal: false, isFallback: true, requestedPort: preferred };
  }

  throw new Error(
    `No available port found in range ${rangeStart}–${rangeEnd}. ` +
    `All ports are in use.`,
  );
}

/** One `listen` call. A failed one leaves no handler behind, so it can be repeated. */
function listenOnce(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onListening = (): void => resolve();
    // Left in place once listening, where its reject does nothing.
    server.once("error", (err) => {
      server.off("listening", onListening);
      reject(err);
    });
    server.once("listening", onListening);
    server.listen(port, LOOPBACK_HOST);
  });
}

/**
 * Listen on the port `allocation` chose. When another process has taken it
 * since, choose again from the port originally requested, without the retry
 * delays of the first allocation, and listen on that.
 *
 * @returns The allocation the server is really listening on.
 * @throws {Error} When every attempt lost its port, or at once on any other listen error.
 */
export async function listenOnAvailablePort(
  server: Server,
  allocation: PortAllocationResult,
): Promise<PortAllocationResult> {
  let current = allocation;
  for (let attempt = 1; ; attempt++) {
    try {
      await listenOnce(server, current.port);
      return current;
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code === "EACCES") throw permissionDeniedError(current.port);
      if (code !== "EADDRINUSE") throw err;
      if (attempt === MAX_LISTEN_ATTEMPTS) {
        throw new Error(
          `Port ${current.port} became unavailable during startup, as did every port tried before it ` +
          `(${MAX_LISTEN_ATTEMPTS} attempts). Please try again.`,
        );
      }
    }
    current = await findAvailablePort(allocation.requestedPort);
  }
}
