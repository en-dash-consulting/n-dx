import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  computeFindingHash,
  loadAcknowledged,
  saveAcknowledged,
  acknowledgeFinding,
  isAcknowledged,
  isAcknowledgedFuzzy,
  isAcknowledgedExact,
} from "../../../src/analyze/acknowledge.js";

describe("computeFindingHash", () => {
  it("produces stable hashes for the same input", () => {
    const finding = { type: "anti-pattern", scope: "core", text: "God object detected" };
    const hash1 = computeFindingHash(finding);
    const hash2 = computeFindingHash(finding);
    expect(hash1).toBe(hash2);
    expect(hash1).toHaveLength(12);
  });

  it("normalizes numbers so count changes don't alter the hash", () => {
    const a = { type: "anti-pattern", scope: "core", text: "Hub function called from 17 files" };
    const b = { type: "anti-pattern", scope: "core", text: "Hub function called from 23 files" };
    expect(computeFindingHash(a)).toBe(computeFindingHash(b));
  });

  it("produces different hashes for different scopes", () => {
    const a = { type: "anti-pattern", scope: "core", text: "Bad pattern" };
    const b = { type: "anti-pattern", scope: "utils", text: "Bad pattern" };
    expect(computeFindingHash(a)).not.toBe(computeFindingHash(b));
  });

  it("produces different hashes for different types", () => {
    const a = { type: "anti-pattern", scope: "core", text: "Some issue" };
    const b = { type: "suggestion", scope: "core", text: "Some issue" };
    expect(computeFindingHash(a)).not.toBe(computeFindingHash(b));
  });

  it("is case-insensitive", () => {
    const a = { type: "anti-pattern", scope: "core", text: "Hardcoded Secret" };
    const b = { type: "anti-pattern", scope: "core", text: "hardcoded secret" };
    expect(computeFindingHash(a)).toBe(computeFindingHash(b));
  });
});

describe("acknowledgeFinding / isAcknowledged", () => {
  it("adds an entry and marks it acknowledged", () => {
    const store = { version: 1 as const, findings: [] };
    const updated = acknowledgeFinding(store, "abc123", "test finding", "deferred", "user");
    expect(updated.findings).toHaveLength(1);
    expect(updated.findings[0].hash).toBe("abc123");
    expect(updated.findings[0].reason).toBe("deferred");
    expect(isAcknowledged(updated, "abc123")).toBe(true);
  });

  it("deduplicates on hash (updates existing)", () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(store, "abc123", "text v1", "deferred", "user");
    store = acknowledgeFinding(store, "abc123", "text v2", "architectural", "user");
    expect(store.findings).toHaveLength(1);
    expect(store.findings[0].reason).toBe("architectural");
    expect(store.findings[0].text).toBe("text v2");
  });

  it("returns false for unknown hashes", () => {
    const store = { version: 1 as const, findings: [] };
    expect(isAcknowledged(store, "unknown")).toBe(false);
  });

  it("stores type and scope when provided", () => {
    const store = { version: 1 as const, findings: [] };
    const updated = acknowledgeFinding(store, "h1", "text", "ack", "user", "anti-pattern", "core");
    expect(updated.findings[0].type).toBe("anti-pattern");
    expect(updated.findings[0].scope).toBe("core");
  });
});

describe("isAcknowledgedFuzzy", () => {
  it("matches by exact hash (fast path)", () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(store, "abc123", "some text", "ack", "user", "anti-pattern", "core");
    expect(isAcknowledgedFuzzy(store, {
      hash: "abc123", type: "anti-pattern", scope: "core", text: "some text",
    })).toBe(true);
  });

  it("matches similar text with same type+scope after zone rename", () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(
      store, "old-hash",
      "bidirectional coupling between game-engine and world-ui",
      "completed", "self-heal", "anti-pattern", "game-engine",
    );
    expect(isAcknowledgedFuzzy(store, {
      hash: "new-hash",
      type: "anti-pattern",
      scope: "game-engine",
      text: "bidirectional coupling between game-engine and world-inventory-ui",
    })).toBe(true);
  });

  it("does not match when type differs", () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(
      store, "old-hash", "bidirectional coupling between A and B",
      "completed", "self-heal", "anti-pattern", "core",
    );
    expect(isAcknowledgedFuzzy(store, {
      hash: "new-hash",
      type: "suggestion",
      scope: "core",
      text: "bidirectional coupling between A and B",
    })).toBe(false);
  });

  it("does not match when scope differs", () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(
      store, "old-hash", "bidirectional coupling between A and B",
      "completed", "self-heal", "anti-pattern", "core",
    );
    expect(isAcknowledgedFuzzy(store, {
      hash: "new-hash",
      type: "anti-pattern",
      scope: "utils",
      text: "bidirectional coupling between A and B",
    })).toBe(false);
  });

  it("does not match completely different text", () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(
      store, "old-hash", "god object with too many methods",
      "completed", "self-heal", "anti-pattern", "core",
    );
    expect(isAcknowledgedFuzzy(store, {
      hash: "new-hash",
      type: "anti-pattern",
      scope: "core",
      text: "circular dependency detected in module graph",
    })).toBe(false);
  });

  it("returns false for empty store", () => {
    const store = { version: 1 as const, findings: [] };
    expect(isAcknowledgedFuzzy(store, {
      hash: "h1", type: "anti-pattern", scope: "core", text: "some finding",
    })).toBe(false);
  });
});

// Tests-map findings share one sentence template per kind, so fuzzy text and
// the digit-blind hash would let one acknowledgement hide another file's.
describe("isAcknowledgedFuzzy / isAcknowledgedExact over tests-map findings", () => {
  const finding = (text: string) => {
    const f = { type: "anti-pattern", scope: "core", text };
    return { ...f, hash: computeFindingHash(f) };
  };
  const ackOf = (text: string) => {
    const f = finding(text);
    return acknowledgeFinding({ version: 1, findings: [] }, f.hash, f.text, "doesnt-apply", "user", f.type, f.scope);
  };
  const both = (store: ReturnType<typeof ackOf>, text: string) =>
    [isAcknowledgedFuzzy(store, finding(text)), isAcknowledgedExact(store, finding(text))];

  it("leaves another file's untested finding visible", () => {
    const store = ackOf("Untested: src/alpha.ts exports 2 functions no test reaches (parse, print)");
    expect(both(store, "Untested: src/omega.ts exports 2 functions no test reaches (parse, print)")).toEqual([false, false]);
  });

  it("leaves another test's tier mismatch visible", () => {
    const store = ackOf("Tier mismatch: tests/unit/alpha.test.ts is a unit test but spawns a process (spawn, tests/unit/alpha.test.ts:4)");
    expect(both(store, "Tier mismatch: tests/unit/omega.test.ts is a unit test but spawns a process (spawn, tests/unit/omega.test.ts:4)"))
      .toEqual([false, false]);
  });

  it("leaves visible a file whose name differs only in a digit, though the hashes collide", () => {
    const store = ackOf("Untested: src/v1.ts exports 1 function no test reaches (run)");
    const other = finding("Untested: src/v2.ts exports 1 function no test reaches (run)");
    expect(other.hash).toBe(store.findings[0].hash);
    expect(both(store, other.text)).toEqual([false, false]);
  });

  it("keeps the same file acknowledged when its counts, names or call sites change", () => {
    const untested = ackOf("Untested: src/alpha.ts exports 2 functions no test reaches (parse, print)");
    expect(both(untested, "Untested: src/alpha.ts exports 9 functions no test reaches (load, save, …)")).toEqual([true, true]);
    const tier = ackOf("Tier mismatch: tests/unit/a.test.ts is a unit test but spawns a process (spawn, tests/unit/a.test.ts:4)");
    expect(both(tier, "Tier mismatch: tests/unit/a.test.ts is a unit test but binds a port (listen, tests/helpers/h.ts:80); 2 more not listed, 3 in all"))
      .toEqual([true, true]);
  });

  it("does not let one kind acknowledge the other for the same file", () => {
    const store = ackOf("Untested: tests/unit/a.test.ts exports 1 function no test reaches (run)");
    expect(both(store, "Tier mismatch: tests/unit/a.test.ts is a unit test but spawns a process (spawn, x:1)")).toEqual([false, false]);
  });

  it("still matches any other finding fuzzily and by hash", () => {
    const store = ackOf("bidirectional coupling between game-engine and world-ui");
    expect(both(store, "bidirectional coupling between game-engine and world-inventory-ui")).toEqual([true, false]);
    expect(both(store, "bidirectional coupling between game-engine and world-ui")).toEqual([true, true]);
  });
});

describe("loadAcknowledged / saveAcknowledged", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "rex-ack-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("returns empty store when file does not exist", async () => {
    const store = await loadAcknowledged(tempDir);
    expect(store.version).toBe(1);
    expect(store.findings).toEqual([]);
  });

  it("round-trips save → load", async () => {
    let store = { version: 1 as const, findings: [] };
    store = acknowledgeFinding(store, "hash1", "finding text", "deferred", "hench");
    await saveAcknowledged(tempDir, store);

    const loaded = await loadAcknowledged(tempDir);
    expect(loaded.findings).toHaveLength(1);
    expect(loaded.findings[0].hash).toBe("hash1");
    expect(loaded.findings[0].reason).toBe("deferred");
    expect(loaded.findings[0].acknowledgedBy).toBe("hench");
  });

  it("produces valid JSON on disk", async () => {
    const store = acknowledgeFinding(
      { version: 1, findings: [] },
      "abc", "text", "false_positive", "user",
    );
    await saveAcknowledged(tempDir, store);
    const raw = await readFile(join(tempDir, "acknowledged-findings.json"), "utf-8");
    const parsed = JSON.parse(raw);
    expect(parsed.version).toBe(1);
    expect(parsed.findings).toHaveLength(1);
  });
});
