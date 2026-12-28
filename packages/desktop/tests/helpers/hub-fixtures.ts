import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { LocateDeps } from "../../src/main/connection.js";
import { HubClient } from "../../src/main/hub-client.js";

export const TOKEN = "per-user-token-value";

/** Returns an `ndxHome(files)` that makes a temp per-user dir and queues its removal on `cleanups`. */
export function ndxHomes(cleanups: Array<() => void>): (files: Record<string, string>) => string {
  return (files) => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-desktop-hub-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    return dir;
  };
}

export function deps(alive: boolean, seenClients: HubClient[] = []): LocateDeps {
  return {
    isOwnProcess: () => alive,
    makeClient: (port, token) => {
      const client = new HubClient(port, token);
      seenClients.push(client);
      return client;
    },
  };
}
