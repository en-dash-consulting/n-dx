/**
 * The ports ndx never falls back to, because browsers refuse to open them.
 *
 * Core may not import the web package, so each keeps its own list. They must
 * be equal, and every entry must be a port fetch really refuses.
 *
 * @see packages/core/web.js — findRelocationPort
 * @see packages/web/src/server/port.ts — findAvailablePort
 * @see https://fetch.spec.whatwg.org/#port-blocking
 */
import { describe, it, expect } from "vitest";
import { BROWSER_BLOCKED_PORTS as corePorts } from "../../packages/core/web.js";
import { BROWSER_BLOCKED_PORTS as webPorts } from "../../packages/web/dist/server/port.js";

/** Fetch refuses a blocked port before it connects, so nothing is contacted. */
async function fetchRefuses(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5_000) });
    return false;
  } catch (err) {
    return err.cause?.message === "bad port";
  }
}

describe("browser-blocked ports", () => {
  it("are the same in core and web", () => {
    expect([...corePorts]).toEqual([...webPorts]);
  });

  it("are all refused by fetch", async () => {
    expect(corePorts.size).toBeGreaterThan(0);
    const accepted = [];
    for (const port of new Set([...corePorts, ...webPorts])) {
      if (!(await fetchRefuses(port))) accepted.push(port);
    }
    expect(accepted).toEqual([]);
  });
});
