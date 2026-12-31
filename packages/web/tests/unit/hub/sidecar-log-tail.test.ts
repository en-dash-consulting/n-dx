/**
 * How the hub reads a sidecar's log for the bind error of a lost port: only
 * the last SIDECAR_LOG_TAIL_BYTES of this launch's output, never a cut line.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SIDECAR_LOG_TAIL_BYTES, reportsAddressInUse } from "../../../src/hub/sidecars.js";
import { removeTempDir } from "../../helpers/temp-dir.js";

const PORT = 41234;
const bindError = `listen failed: listen EADDRINUSE: address already in use 127.0.0.1:${PORT}\n`;
/** Lines of other output, at least `bytes` long. */
const filler = (bytes: number): string => `${"x".repeat(99)}\n`.repeat(Math.ceil(bytes / 100));

let dir: string;
let logFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ndx-sidecar-log-"));
  logFile = join(dir, "sidecar.log");
});

afterEach(async () => {
  await removeTempDir(dir);
});

describe("reportsAddressInUse", () => {
  it("finds the bind error at the end of a log larger than the cap, reading neither past the cap nor before this launch", async () => {
    const earlier = `[hub] earlier launch\n${bindError}[hub] starting serve.cjs on port ${PORT}\n`;
    const offset = Buffer.byteLength(earlier);

    writeFileSync(logFile, earlier + filler(2 * SIDECAR_LOG_TAIL_BYTES) + bindError);
    expect(await reportsAddressInUse(logFile, offset, PORT)).toBe(true);

    // This launch's error, further back than the cap: left to the listener check.
    writeFileSync(logFile, earlier + bindError + filler(SIDECAR_LOG_TAIL_BYTES));
    expect(await reportsAddressInUse(logFile, offset, PORT)).toBe(false);

    // An earlier launch's error, inside the cap: not this launch's.
    writeFileSync(logFile, `${earlier}listening on ${PORT}\n`);
    expect(await reportsAddressInUse(logFile, offset, PORT)).toBe(false);
  });

  it("drops the tail's cut first line, so a cut port number cannot match", async () => {
    // The tail starts right after "5": its first line reads `41234 EADDRINUSE`.
    const cut = `${PORT} EADDRINUSE\n`;
    const rest = `${"y".repeat(SIDECAR_LOG_TAIL_BYTES - cut.length - 1)}\n`;
    writeFileSync(logFile, `held 5${cut}${rest}`);
    expect(await reportsAddressInUse(logFile, 0, PORT)).toBe(false);
    expect(await reportsAddressInUse(logFile, 0, Number(`5${PORT}`))).toBe(false);
  });

  it("finds nothing in a log that does not exist", async () => {
    expect(await reportsAddressInUse(join(dir, "missing.log"), 0, PORT)).toBe(false);
  });
});
