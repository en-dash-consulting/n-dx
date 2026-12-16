/**
 * Find this user's running hub the way `ndx start` does: `hub.pid` in the
 * per-user directory names its pid and port, and `GET /api/hub/health` must
 * answer from that same pid.
 *
 * The token is only sent to the port `hub.pid` records, and only while that
 * pid is alive and this user's (a null signal is accepted). Core additionally
 * lists the port's listeners with lsof; the desktop runs no child process for
 * that, so it relies on the pid check and then refuses to continue when the
 * health answer names a different pid.
 */

import { HubClient } from "./hub-client.js";
import { readAuthToken, readConfiguredHubPort, readHubPid } from "./home.js";

export type HubLocation =
  /** `buildVersion`: health's `build.version` (`@n-dx/web`'s), null when the hub reports none. */
  | { kind: "found"; client: HubClient; pid: number; buildVersion: string | null }
  /** No live hub recorded: one may be started on `port`. */
  | { kind: "absent"; port: number; reason: string }
  /** A hub is recorded and alive but did not answer as itself; never start another. */
  | { kind: "unresponsive"; port: number; reason: string };

export interface LocateDeps {
  /** Whether `pid` is a live process of this user. */
  isOwnProcess(pid: number): boolean;
  makeClient(port: number, token: string | null): HubClient;
}

export function isOwnProcess(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // ESRCH: gone; EPERM: another user's process. Neither is our hub.
    return false;
  }
}

const DEFAULT_DEPS: LocateDeps = {
  isOwnProcess,
  makeClient: (port, token) => new HubClient(port, token),
};

/**
 * @param portOverride `--hub-port`: where to look, and start, when no hub is
 *   recorded. A live recorded hub wins over it — there is one hub per user.
 */
export async function locateHub(ndxHome: string, portOverride: number | null, deps: LocateDeps = DEFAULT_DEPS): Promise<HubLocation> {
  const recorded = readHubPid(ndxHome);
  const fallbackPort = portOverride ?? readConfiguredHubPort(ndxHome);
  if (!recorded) return { kind: "absent", port: fallbackPort, reason: "No n-dx hub is running." };
  if (!deps.isOwnProcess(recorded.pid)) {
    return { kind: "absent", port: fallbackPort, reason: `The recorded n-dx hub (PID ${recorded.pid}) is not running.` };
  }

  const client = deps.makeClient(recorded.port, readAuthToken(ndxHome));
  const { status, body } = await client.health();
  const health = (body ?? {}) as { ok?: unknown; pid?: unknown; build?: { version?: unknown } | null };
  if (status === 200 && health.ok === true && health.pid === recorded.pid) {
    const version = health.build?.version;
    return { kind: "found", client, pid: recorded.pid, buildVersion: typeof version === "string" && version ? version : null };
  }
  if (status === 0) {
    return { kind: "unresponsive", port: recorded.port, reason: `The n-dx hub (PID ${recorded.pid}) is not answering on port ${recorded.port}.` };
  }
  if (status === 200) {
    return { kind: "unresponsive", port: recorded.port, reason: `Port ${recorded.port} answered, but not as the recorded n-dx hub (PID ${recorded.pid}).` };
  }
  return { kind: "unresponsive", port: recorded.port, reason: `The n-dx hub on port ${recorded.port} refused the health check (HTTP ${status}).` };
}
