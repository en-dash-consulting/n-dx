import { afterEach, describe, expect, it } from "vitest";

import { locateHub } from "../../src/main/connection.js";
import type { HubClient } from "../../src/main/hub-client.js";
import { deps, ndxHomes } from "../helpers/hub-fixtures.js";

// The tests that talk to a loopback hub are in tests/integration/hub-connection.test.ts.

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
const ndxHome = ndxHomes(cleanups);

describe("locateHub", () => {
  it("is absent with no hub.pid, on the configured port or the override, and sends nothing", async () => {
    const clients: HubClient[] = [];
    expect(await locateHub(ndxHome({}), null, deps(true, clients))).toMatchObject({ kind: "absent", port: 3117 });
    expect(await locateHub(ndxHome({ "config.json": JSON.stringify({ hub: { port: 4555 } }) }), null, deps(true, clients))).toMatchObject({ kind: "absent", port: 4555 });
    expect(await locateHub(ndxHome({}), 4999, deps(true, clients))).toMatchObject({ kind: "absent", port: 4999 });
    expect(clients).toHaveLength(0);
  });
});
