import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { platform, tmpdir } from "node:os";
import {
  readUpdateHold,
  takeHeldForUpdateOutcome,
  writeHeldForUpdateOutcome,
  removeUpdateHold,
  writeUpdateHold,
} from "../../src/update-hold.js";

let home: string;
beforeAll(() => { home = mkdtempSync(join(tmpdir(), "ndx-update-hold-")); });
afterAll(() => { rmSync(home, { recursive: true, force: true }); });

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const hold = { holder: "desktop", reason: "update", since: "2026-12-15T11:59:00.000Z", expiresAt: "2026-12-15T12:01:00.000Z" };

describe("update hold file", () => {
  it("reads back a hold in force", () => {
    const path = join(home, "in-force.json");
    writeUpdateHold(path, hold);
    expect(readUpdateHold(path, NOW)).toEqual(hold);
  });

  it.skipIf(platform() === "win32")("is written owner-only", () => {
    const path = join(home, "modes.json");
    writeUpdateHold(path, hold);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("is no hold when missing, expired, malformed or unnamed", () => {
    expect(readUpdateHold(undefined, NOW)).toBeNull();
    expect(readUpdateHold(join(home, "absent.json"), NOW)).toBeNull();
    const expired = join(home, "expired.json");
    writeUpdateHold(expired, { ...hold, expiresAt: "2026-12-15T12:00:00.000Z" });
    expect(readUpdateHold(expired, NOW)).toBeNull();
    const malformed = join(home, "malformed.json");
    writeFileSync(malformed, "{not json");
    expect(readUpdateHold(malformed, NOW)).toBeNull();
    const badExpiry = join(home, "bad-expiry.json");
    writeFileSync(badExpiry, JSON.stringify({ ...hold, expiresAt: "soon" }));
    expect(readUpdateHold(badExpiry, NOW)).toBeNull();
    const noHolder = join(home, "no-holder.json");
    writeFileSync(noHolder, JSON.stringify({ expiresAt: hold.expiresAt }));
    expect(readUpdateHold(noHolder, NOW)).toBeNull();
  });

  it("removes the file, and removing none is not an error", () => {
    const path = join(home, "removed.json");
    writeUpdateHold(path, hold);
    removeUpdateHold(path);
    expect(existsSync(path)).toBe(false);
    expect(() => removeUpdateHold(path)).not.toThrow();
  });
});

describe("held-for-update outcome file", () => {
  it("round-trips a count and a loop, and is removed once read", () => {
    const path = join(home, "outcome.json");
    writeHeldForUpdateOutcome(path, 3);
    expect(takeHeldForUpdateOutcome(path)).toEqual({ remaining: 3 });
    expect(existsSync(path)).toBe(false);
    writeHeldForUpdateOutcome(path, null);
    expect(takeHeldForUpdateOutcome(path)).toEqual({ remaining: null });
  });

  it("is no outcome when missing or malformed, and a malformed one is removed", () => {
    expect(takeHeldForUpdateOutcome(join(home, "no-outcome.json"))).toBeNull();
    const malformed = join(home, "bad-outcome.json");
    writeFileSync(malformed, JSON.stringify({ outcome: "held-for-update", remaining: "soon" }));
    expect(takeHeldForUpdateOutcome(malformed)).toBeNull();
    expect(existsSync(malformed)).toBe(false);
    writeFileSync(malformed, JSON.stringify({ outcome: "done", remaining: 1 }));
    expect(takeHeldForUpdateOutcome(malformed)).toBeNull();
  });
});
