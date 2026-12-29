/**
 * Outside a unit tier the unit-tier guard (tests/unit-tier-guard.mjs) is
 * installed but inactive, and its net.Server.listen patch must be Node's own
 * listen: an option JSON cannot hold (a cycle, a BigInt) still binds.
 */
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";

/** Bind `options` and return the bound port, closing the server after. */
function listenOnce(options) {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options, () => {
      const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
      server.close(() => resolve(port));
    });
  });
}

describe("unit-tier guard, inactive: listen", () => {
  it("is patched here, so the test exercises the guard", () => {
    expect(Function.prototype.toString.call(createServer().listen)).not.toMatch(/\[native code\]/);
  });

  it("binds with a cyclic option, as Node does without the guard", async () => {
    const options = { port: 0, host: "127.0.0.1" };
    options.self = options;
    expect(await listenOnce(options)).toBeGreaterThan(0);
  });

  it("binds with a BigInt option, as Node does without the guard", async () => {
    expect(await listenOnce({ port: 0, host: "127.0.0.1", backlogHint: 1n })).toBeGreaterThan(0);
  });
});
